//! Byte framing shared by streaming providers. JSON and stop reasons are provider-specific.
//! Process CR immediately. A following LF, even in the next chunk, belongs to that CR.
//! https://html.spec.whatwg.org/multipage/server-sent-events.html#parsing-an-event-stream

use crate::error::ApiError;

#[derive(Debug, Default)]
pub(crate) struct SseDecoder {
    line: Vec<u8>,
    data: String,
    first_line_read: bool,
    after_cr: bool,
    ping: bool,
    done: bool,
    pending_error: Option<ApiError>,
}

impl SseDecoder {
    pub(crate) const fn is_done(&self) -> bool {
        self.done && self.pending_error.is_none()
    }

    /// An HTTP chunk may contain many good frames followed by a bad one.
    /// Drain the good prefix first, then fail before another network read.
    pub(crate) fn defer(&mut self, error: ApiError) {
        self.done = true;
        self.pending_error = Some(error);
    }

    pub(crate) fn check_error(&mut self) -> Result<(), ApiError> {
        self.pending_error.take().map_or(Ok(()), Err)
    }

    pub(crate) fn parse<T>(
        &mut self,
        frames: Vec<String>,
        mut decode: impl FnMut(String) -> Result<T, ApiError>,
    ) -> Result<Vec<T>, ApiError> {
        let mut output = Vec::with_capacity(frames.len());
        for frame in frames {
            match decode(frame) {
                Ok(value) => output.push(value),
                Err(error) => {
                    self.defer(error);
                    break;
                }
            }
        }
        if output.is_empty() {
            self.check_error()?;
        }
        Ok(output)
    }

    pub(crate) fn push(&mut self, chunk: &[u8]) -> Result<Vec<String>, ApiError> {
        self.check_error()?;
        let mut frames = Vec::new();
        for &byte in chunk {
            if self.done {
                break;
            }
            if std::mem::take(&mut self.after_cr) && byte == b'\n' {
                continue;
            }
            if matches!(byte, b'\r' | b'\n') {
                self.after_cr = byte == b'\r';
                if let Err(error) = self.read_line(&mut frames) {
                    self.defer(error);
                    if frames.is_empty() {
                        self.check_error()?;
                    }
                    break;
                }
            } else {
                self.line.push(byte);
            }
        }
        Ok(frames)
    }

    /// Some providers close immediately after a complete final JSON value.
    /// Pass it on for strict validation. EOF alone never confirms a successful completion.
    pub(crate) fn finish(&mut self) -> Result<Vec<String>, ApiError> {
        self.check_error()?;
        let mut frames = Vec::new();
        if !self.done {
            if !self.line.is_empty() {
                self.read_line(&mut frames)?;
            }
            self.dispatch(&mut frames);
            self.done = true;
        }
        Ok(frames)
    }

    fn read_line(&mut self, frames: &mut Vec<String>) -> Result<(), ApiError> {
        let mut line = std::str::from_utf8(&self.line)
            .map_err(|_| ApiError::InvalidSseFrame("non-UTF-8 event stream"))?;
        if !std::mem::replace(&mut self.first_line_read, true) {
            line = line.strip_prefix('\u{feff}').unwrap_or(line);
        }
        if line.is_empty() {
            self.dispatch(frames);
        } else {
            let (field, raw) = line.split_once(':').unwrap_or((line, ""));
            let value = raw.strip_prefix(' ').unwrap_or(raw);
            match field {
                "data" => {
                    self.data.push_str(value);
                    self.data.push('\n');
                }
                "event" => self.ping = value.trim() == "ping",
                _ => {} // comments, id, retry, and extensions
            }
        }
        self.line.clear();
        Ok(())
    }

    fn dispatch(&mut self, frames: &mut Vec<String>) {
        self.data.pop(); // SSE appends one newline per data field
        if !std::mem::take(&mut self.ping) && !self.data.trim().is_empty() {
            if self.data.trim() == "[DONE]" {
                self.done = true;
            } else {
                frames.push(std::mem::take(&mut self.data));
            }
        }
        self.data.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::SseDecoder;

    #[test]
    fn mixed_line_endings_bom_and_utf8_are_independent_of_chunk_boundaries() {
        let input = concat!(
            "\u{feff}data: начало 🛰\r\n\r\n",
            ": comment\rdata:  keep space\ndata\ndata:last\n\n",
            "event: ping\rdata: ignored\r\r",
            "event: ping\nevent: result\ndata: 3\r\r",
            "data: [DONE]\r\n\n",
            "data: never\n\n"
        )
        .as_bytes();
        for split in 0..=input.len() {
            let mut parser = SseDecoder::default();
            let mut frames = parser.push(&input[..split]).unwrap();
            frames.extend(parser.push(&input[split..]).unwrap());
            assert!(parser.is_done(), "split {split}");
            assert!(parser.finish().unwrap().is_empty());
            assert!(parser.push(b"data: ignored\n\n").unwrap().is_empty());
            assert_eq!(
                frames,
                ["начало 🛰", " keep space\n\nlast", "3"],
                "split {split}"
            );
        }
    }

    #[test]
    fn single_bytes_and_final_data_without_a_blank_line() {
        let mut parser = SseDecoder::default();
        for byte in "data: первая\r\ndata: строка 🌱".as_bytes() {
            assert!(parser.push(&[*byte]).unwrap().is_empty());
        }
        assert_eq!(parser.finish().unwrap(), ["первая\nстрока 🌱"]);
        assert!(parser.finish().unwrap().is_empty());
    }

    #[test]
    fn partial_code_points_are_never_silently_substituted() {
        let mut parser = SseDecoder::default();
        parser.push(b"data: \xf0\x9f").unwrap();
        assert!(parser.finish().is_err());
        assert!(SseDecoder::default().push(b"data: \xff\n\n").is_err());
    }
}
