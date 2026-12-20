//! Render available text immediately. Tool execution and previews wait for
//! validation of the complete message in api::PendingBlocks.

use std::{collections::BTreeMap, io::Write};

use api::{ContentBlockDelta, MessageResponse, OutputContentBlock, PendingBlocks, StreamEvent};
use runtime::{AssistantEvent, RuntimeError};

use super::{
    format_tool_call_start, render_thinking_block_summary, InternalPromptProgressReporter,
    MarkdownStreamState, TerminalRenderer,
};

#[derive(Default)]
pub(super) struct StreamOutput {
    pending: PendingBlocks,
    renderer: TerminalRenderer,
    text: BTreeMap<u32, MarkdownStreamState>,
}

fn output_error(error: impl std::fmt::Display) -> RuntimeError {
    RuntimeError::new(error.to_string())
}

fn display(out: &mut dyn Write, rendered: &str) -> Result<(), RuntimeError> {
    out.write_all(rendered.as_bytes())
        .and_then(|()| out.flush())
        .map_err(output_error)
}

impl StreamOutput {
    pub(super) fn push(
        &mut self,
        event: &StreamEvent,
        out: &mut dyn Write,
        progress: Option<&InternalPromptProgressReporter>,
    ) -> Result<(), RuntimeError> {
        if let Err(error) = self.pending.push(event) {
            self.flush(out)?;
            return Err(output_error(error));
        }
        match event {
            StreamEvent::MessageStart(start) => {
                for (index, block) in start.message.content.iter().enumerate() {
                    let index = u32::try_from(index).map_err(output_error)?;
                    self.start(index, block, out, progress)?;
                }
            }
            StreamEvent::ContentBlockStart(start) => {
                self.start(start.index, &start.content_block, out, progress)?;
            }
            StreamEvent::ContentBlockDelta(delta) => {
                if let ContentBlockDelta::TextDelta { text } = &delta.delta {
                    self.append(delta.index, text, out, progress)?;
                }
            }
            StreamEvent::ContentBlockStop(stop) => {
                if let Some(mut text) = self.text.remove(&stop.index) {
                    if let Some(rendered) = text.flush(&self.renderer) {
                        display(out, &rendered)?;
                    }
                }
            }
            StreamEvent::MessageDelta(_) => {}
            StreamEvent::MessageStop(_) => self.flush(out)?,
        }
        Ok(())
    }

    fn start(
        &mut self,
        index: u32,
        block: &OutputContentBlock,
        out: &mut dyn Write,
        progress: Option<&InternalPromptProgressReporter>,
    ) -> Result<(), RuntimeError> {
        match block {
            OutputContentBlock::Text { text } => self.append(index, text, out, progress),
            OutputContentBlock::Thinking { thinking, .. } => {
                render_thinking_block_summary(out, Some(thinking.chars().count()), false)
            }
            OutputContentBlock::RedactedThinking { .. } => {
                render_thinking_block_summary(out, None, true)
            }
            OutputContentBlock::ToolUse { .. } => Ok(()),
        }
    }

    fn append(
        &mut self,
        index: u32,
        text: &str,
        out: &mut dyn Write,
        progress: Option<&InternalPromptProgressReporter>,
    ) -> Result<(), RuntimeError> {
        if !text.is_empty() {
            if let Some(progress) = progress {
                progress.mark_text_phase(text);
            }
            if let Some(rendered) = self
                .text
                .entry(index)
                .or_default()
                .push(&self.renderer, text)
            {
                display(out, &rendered)?;
            }
        }
        Ok(())
    }

    pub(super) fn flush(&mut self, out: &mut dyn Write) -> Result<(), RuntimeError> {
        for mut text in std::mem::take(&mut self.text).into_values() {
            if let Some(rendered) = text.flush(&self.renderer) {
                display(out, &rendered)?;
            }
        }
        Ok(())
    }

    pub(super) fn finish(
        mut self,
        out: &mut dyn Write,
    ) -> Result<Option<Vec<AssistantEvent>>, RuntimeError> {
        self.flush(out)?;
        self.pending.finish().map_err(output_error)
    }
}

pub(super) fn response_to_events(
    response: MessageResponse,
    out: &mut dyn Write,
) -> Result<Vec<AssistantEvent>, RuntimeError> {
    let mut output = StreamOutput::default();
    for (index, block) in response.content.iter().enumerate() {
        output.start(
            u32::try_from(index).map_err(output_error)?,
            block,
            out,
            None,
        )?;
        output.flush(out)?;
    }
    PendingBlocks::from_response(response).map_err(output_error)
}

pub(super) fn display_tools(
    events: &[AssistantEvent],
    out: &mut dyn Write,
    progress: Option<&InternalPromptProgressReporter>,
) -> Result<(), RuntimeError> {
    for event in events {
        if let AssistantEvent::ToolUse { name, input, .. } = event {
            if let Some(progress) = progress {
                progress.mark_tool_phase(name, input);
            }
            writeln!(out, "\n{}", format_tool_call_start(name, input))
                .and_then(|()| out.flush())
                .map_err(output_error)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    fn event(value: Value) -> StreamEvent {
        serde_json::from_value(value).unwrap()
    }

    fn start(index: u32, id: &str) -> StreamEvent {
        event(
            json!({"type":"content_block_start","index":index,"content_block":{
                "type":"tool_use","id":id,"name":"read_file","input":{}
            }}),
        )
    }

    fn fragment(index: u32, value: &str) -> StreamEvent {
        event(json!({"type":"content_block_delta","index":index,"delta":{
            "type":"input_json_delta","partial_json":value
        }}))
    }

    fn text(value: &str) -> StreamEvent {
        event(
            json!({"type":"content_block_start","index":0,"content_block":{"type":"text","text":value}}),
        )
    }

    fn stop(index: u32) -> StreamEvent {
        event(json!({"type":"content_block_stop","index":index}))
    }

    fn reason(value: &str) -> StreamEvent {
        event(json!({"type":"message_delta","delta":{"stop_reason":value}}))
    }

    fn done() -> StreamEvent {
        event(json!({"type":"message_stop"}))
    }

    fn render(
        events: &[StreamEvent],
        out: &mut Vec<u8>,
    ) -> Result<Vec<AssistantEvent>, RuntimeError> {
        let mut output = StreamOutput::default();
        for event in events {
            output.push(event, out, None)?;
        }
        let collected = output.finish(out)?.expect("no retry");
        display_tools(&collected, out, None)?;
        Ok(collected)
    }

    #[test]
    fn push_output_block_renders_markdown_text() {
        let mut out = Vec::new();
        render(&[text("# Heading")], &mut out).unwrap();
        let rendered = String::from_utf8(out).unwrap();
        assert!(rendered.contains("Heading"));
        assert!(rendered.contains('\u{1b}'));
    }

    #[test]
    fn push_output_block_skips_empty_object_prefix_for_tool_streams() {
        let mut out = Vec::new();
        let mut output = StreamOutput::default();
        for event in [
            start(0, "one"),
            fragment(0, r#"{"path":"src/"#),
            fragment(0, r#"a.rs"}"#),
            stop(0),
            reason("tool_use"),
            done(),
        ] {
            output.push(&event, &mut out, None).unwrap();
            assert!(out.is_empty(), "tool preview must wait for the full turn");
        }
        let result = output.finish(&mut out).unwrap().unwrap();
        assert!(
            matches!(&result[0], AssistantEvent::ToolUse{input,..} if input==r#"{"path":"src/a.rs"}"#)
        );
    }

    #[test]
    fn separate_indices_preserve_parallel_tools_and_unrelated_text() {
        let mut out = Vec::new();
        let result = render(
            &[
                text("prefix"),
                start(2, "b"),
                start(1, "a"),
                fragment(1, r#"{"path":"a"#),
                stop(0),
                fragment(2, r#"{"path":"b.rs"}"#),
                stop(2),
                fragment(1, r#".rs"}"#),
                stop(1),
                reason("tool_use"),
                done(),
            ],
            &mut out,
        )
        .unwrap();
        assert!(matches!(&result[..], [
            AssistantEvent::TextDelta(text),
            AssistantEvent::ToolUse{id:a,input:args_a,..},
            AssistantEvent::ToolUse{id:b,input:args_b,..},
            AssistantEvent::Usage(_),
            AssistantEvent::MessageStop,
        ] if text=="prefix" && a=="a" && b=="b" && args_a==r#"{"path":"a.rs"}"# && args_b==r#"{"path":"b.rs"}"#));
        let rendered = String::from_utf8(out).unwrap();
        assert!(rendered.contains("prefix"));
        assert!(rendered.contains("a.rs"));
        assert!(rendered.contains("b.rs"));
    }

    #[test]
    fn incomplete_tools_never_escape_or_suppress_trailing_text() {
        for tail in [
            vec![],
            vec![stop(1)],
            vec![stop(1), reason("tool_use")],
            vec![stop(1), done()],
            vec![stop(1), reason("length"), done()],
            vec![stop(1), reason("content_filter"), done()],
            vec![
                stop(1),
                start(2, "two"),
                fragment(2, "{"),
                stop(2),
                reason("tool_use"),
                done(),
            ],
            vec![fragment(7, "{}")],
        ] {
            let mut out = Vec::new();
            let mut events = vec![
                start(1, "one"),
                fragment(1, r#"{"path":"hidden.rs"}"#),
                text("last visible line"),
            ];
            if tail
                .last()
                .is_some_and(|evt| matches!(evt, StreamEvent::MessageStop(_)))
            {
                events.push(stop(0));
            }
            events.extend(tail);
            assert!(render(&events, &mut out).is_err());
            let rendered = String::from_utf8(out).unwrap();
            assert!(rendered.contains("last visible line"));
            assert!(!rendered.contains("hidden.rs"));
        }
    }

    #[test]
    fn flush_after_transport_failure_drains_pending_text_once() {
        let mut output = StreamOutput::default();
        let mut out = Vec::new();
        output.push(&text("last line"), &mut out, None).unwrap();
        output.flush(&mut out).unwrap();
        output.flush(&mut out).unwrap();
        let rendered = String::from_utf8(out).unwrap();
        assert_eq!(rendered.matches("last line").count(), 1);
    }

    #[test]
    fn fallback_does_not_commit_unconfirmed_or_invalid_tools() {
        for (reason, input) in [
            ("length", json!({})),
            ("end_turn", json!({})),
            ("tool_use", json!([])),
        ] {
            let mut out = Vec::new();
            let response = MessageResponse {
                id: "fixture".into(),
                kind: "message".into(),
                role: "assistant".into(),
                model: "test".into(),
                content: vec![
                    OutputContentBlock::Text {
                        text: "available answer".into(),
                    },
                    OutputContentBlock::ToolUse {
                        id: "ok".into(),
                        name: "read_file".into(),
                        input: json!({"path":"hidden.rs"}),
                    },
                    OutputContentBlock::ToolUse {
                        id: "bad".into(),
                        name: "read_file".into(),
                        input,
                    },
                ],
                stop_reason: Some(reason.into()),
                stop_sequence: None,
                usage: api::Usage::default(),
                request_id: None,
            };
            assert!(response_to_events(response, &mut out).is_err());
            let rendered = String::from_utf8(out).unwrap();
            assert!(rendered.contains("available answer"));
            assert!(!rendered.contains("hidden.rs"));
        }
    }
}
