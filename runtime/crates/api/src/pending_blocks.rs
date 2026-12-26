//! Collect a single provider turn. Only a completely validated turn can
//! expose executable tool events to the conversation runtime.

use std::collections::{BTreeMap, BTreeSet};

use runtime::{AssistantEvent, TokenUsage};

use crate::{ApiError, ContentBlockDelta, MessageResponse, OutputContentBlock, StreamEvent};

type Result<T> = std::result::Result<T, ApiError>;

#[derive(Debug)]
struct Block {
    content: OutputContentBlock,
    // None means no input delta was sent. An explicitly empty delta is
    // different from a complete, argument-less tool call with input {}.
    fragments: Option<String>,
    closed: bool,
}

impl Block {
    fn append(&mut self, delta: &ContentBlockDelta) -> Result<()> {
        if self.closed {
            return Err(ApiError::InvalidSseFrame("delta for a closed block"));
        }
        match (&mut self.content, delta) {
            (OutputContentBlock::Text { text }, ContentBlockDelta::TextDelta { text: part }) => {
                text.push_str(part);
            }
            (
                OutputContentBlock::Thinking { thinking, .. },
                ContentBlockDelta::ThinkingDelta { thinking: part },
            ) => {
                thinking.push_str(part);
            }
            (
                OutputContentBlock::Thinking { signature, .. },
                ContentBlockDelta::SignatureDelta { signature: part },
            ) => {
                signature.get_or_insert_with(String::new).push_str(part);
            }
            (
                OutputContentBlock::ToolUse { input, .. },
                ContentBlockDelta::InputJsonDelta { partial_json },
            ) if input.as_object().is_some_and(serde_json::Map::is_empty) => {
                self.fragments
                    .get_or_insert_with(String::new)
                    .push_str(partial_json);
            }
            _ => {
                return Err(ApiError::InvalidSseFrame(
                    "delta does not match its content block",
                ))
            }
        }
        Ok(())
    }

    fn into_event(self, ids: &mut BTreeSet<String>) -> Result<Option<AssistantEvent>> {
        match self.content {
            OutputContentBlock::Text { text } => {
                Ok((!text.is_empty()).then_some(AssistantEvent::TextDelta(text)))
            }
            OutputContentBlock::Thinking {
                thinking,
                signature,
            } => Ok(Some(AssistantEvent::Thinking {
                thinking,
                signature,
            })),
            OutputContentBlock::RedactedThinking { .. } => Ok(None),
            OutputContentBlock::ToolUse { id, name, input } => {
                if id.trim().is_empty()
                    || id.chars().any(|c| c.is_whitespace() || c.is_control())
                    || name.trim().is_empty()
                    || name.chars().any(char::is_control)
                    || !ids.insert(id.clone())
                {
                    return Err(ApiError::InvalidSseFrame(
                        "invalid or duplicate tool identity",
                    ));
                }
                let input = match self.fragments {
                    Some(raw) => {
                        if !serde_json::from_str::<serde_json::Value>(&raw)
                            .is_ok_and(|value| value.is_object())
                        {
                            return Err(ApiError::InvalidSseFrame(
                                "tool arguments must form a JSON object",
                            ));
                        }
                        raw
                    }
                    None if input.is_object() => input.to_string(),
                    None => {
                        return Err(ApiError::InvalidSseFrame(
                            "tool input must be a JSON object",
                        ))
                    }
                };
                Ok(Some(AssistantEvent::ToolUse { id, name, input }))
            }
        }
    }
}

/// A single-use accumulator. Index order defines message order, independently
/// of the order in which the provider starts or stops parallel calls.
#[derive(Debug, Default)]
pub struct PendingBlocks {
    blocks: BTreeMap<u32, Block>,
    usage: Option<TokenUsage>,
    stop_reason: Option<String>,
    started: bool,
    stopped: bool,
}

impl PendingBlocks {
    fn start(&mut self, index: u32, content: OutputContentBlock, closed: bool) -> Result<()> {
        if self.blocks.contains_key(&index) {
            return Err(ApiError::InvalidSseFrame("duplicate content block index"));
        }
        self.blocks.insert(
            index,
            Block {
                content,
                fragments: None,
                closed,
            },
        );
        Ok(())
    }

    fn initial_content(&mut self, blocks: Vec<OutputContentBlock>, closed: bool) -> Result<()> {
        for (index, block) in blocks.into_iter().enumerate() {
            let index = u32::try_from(index)
                .map_err(|_| ApiError::InvalidSseFrame("content block index overflow"))?;
            self.start(index, block, closed)?;
        }
        Ok(())
    }

    // A provider can report input/cache counters only at message_start and
    // cumulative output counters at each message_delta. Missing fields are 0.
    fn observe_usage(&mut self, current: TokenUsage) {
        let usage = self.usage.get_or_insert_with(TokenUsage::default);
        usage.input_tokens = usage.input_tokens.max(current.input_tokens);
        usage.output_tokens = usage.output_tokens.max(current.output_tokens);
        usage.cache_creation_input_tokens = usage
            .cache_creation_input_tokens
            .max(current.cache_creation_input_tokens);
        usage.cache_read_input_tokens = usage
            .cache_read_input_tokens
            .max(current.cache_read_input_tokens);
    }

    /// Ingest one event. The caller must discard this turn on any error.
    pub fn push(&mut self, event: &StreamEvent) -> Result<()> {
        if self.stopped {
            return Err(ApiError::InvalidSseFrame("event after message stop"));
        }
        if self.stop_reason.is_some()
            && !matches!(
                event,
                StreamEvent::MessageStop(_) | StreamEvent::MessageDelta(_)
            )
        {
            return Err(ApiError::InvalidSseFrame("content after terminal reason"));
        }
        match event {
            StreamEvent::MessageStart(start) => {
                if self.started || !self.blocks.is_empty() {
                    return Err(ApiError::InvalidSseFrame("duplicate message start"));
                }
                self.started = true;
                self.observe_usage(start.message.usage.token_usage());
                self.initial_content(start.message.content.clone(), false)?;
            }
            StreamEvent::ContentBlockStart(start) => {
                self.start(start.index, start.content_block.clone(), false)?;
            }
            StreamEvent::ContentBlockDelta(delta) => {
                self.blocks
                    .get_mut(&delta.index)
                    .ok_or(ApiError::InvalidSseFrame("delta for an unknown block"))?
                    .append(&delta.delta)?;
            }
            StreamEvent::ContentBlockStop(stop) => {
                let block = self
                    .blocks
                    .get_mut(&stop.index)
                    .ok_or(ApiError::InvalidSseFrame("stop for an unknown block"))?;
                if std::mem::replace(&mut block.closed, true) {
                    return Err(ApiError::InvalidSseFrame("duplicate content block stop"));
                }
            }
            StreamEvent::MessageDelta(delta) => {
                if let Some(reason) = &delta.delta.stop_reason {
                    if self
                        .stop_reason
                        .as_ref()
                        .is_some_and(|previous| previous != reason)
                    {
                        return Err(ApiError::InvalidSseFrame("conflicting terminal reasons"));
                    }
                    self.stop_reason = Some(reason.clone());
                }
                self.observe_usage(delta.usage.token_usage());
            }
            StreamEvent::MessageStop(_) => self.stopped = true,
        }
        Ok(())
    }

    /// A complete non-streamed response supplies its own terminal metadata.
    pub fn from_response(response: MessageResponse) -> Result<Vec<AssistantEvent>> {
        let mut turn = Self {
            usage: Some(response.usage.token_usage()),
            stop_reason: response.stop_reason,
            stopped: true,
            ..Self::default()
        };
        turn.initial_content(response.content, true)?;
        turn.finish()?
            .ok_or(ApiError::InvalidSseFrame("empty provider response"))
    }

    /// Return None only for an empty stream that can use the existing
    /// non-streaming fallback. A broken tool turn must never trigger a retry.
    pub fn finish(self) -> Result<Option<Vec<AssistantEvent>>> {
        let incomplete = match self.stop_reason.as_deref() {
            Some("length") => Some("length"),
            Some("max_tokens") => Some("max_tokens"),
            Some("model_context_window_exceeded") => Some("model_context_window_exceeded"),
            Some("content_filter") => Some("content_filter"),
            _ => None,
        };
        let has_tools = self
            .blocks
            .values()
            .any(|block| matches!(block.content, OutputContentBlock::ToolUse { .. }));
        let expects_tools = self.stop_reason.as_deref() == Some("tool_use");
        if has_tools != expects_tools
            || (has_tools && (!self.stopped || self.blocks.values().any(|block| !block.closed)))
        {
            return Err(ApiError::InvalidSseFrame(match incomplete {
                Some("length") => "incomplete tool group (length)",
                Some("max_tokens") => "incomplete tool group (max_tokens)",
                Some("content_filter") => "incomplete tool group (content_filter)",
                Some(_) => "incomplete tool group (model_context_window_exceeded)",
                None => "incomplete or unconfirmed tool group",
            }));
        }
        let mut ids = BTreeSet::new();
        let mut events = Vec::new();
        for block in self.blocks.into_values() {
            if let Some(event) = block.into_event(&mut ids)? {
                events.push(event);
            }
        }
        if !self.stopped
            && !events
                .iter()
                .any(|event| matches!(event, AssistantEvent::TextDelta(_)))
        {
            return Ok(None);
        }
        if let Some(usage) = self.usage {
            events.push(AssistantEvent::Usage(usage));
        }
        if let Some(reason) = incomplete {
            events.push(AssistantEvent::Incomplete {
                reason: reason.into(),
            });
        }
        // At text-only EOF the already received text remains available.
        // Tool-bearing turns passed the explicit terminal checks above.
        events.push(AssistantEvent::MessageStop);
        Ok(Some(events))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    fn event(value: Value) -> StreamEvent {
        serde_json::from_value(value).unwrap()
    }

    fn tool(index: u32, id: &str, input: Value) -> StreamEvent {
        event(json!({"type":"content_block_start","index":index,
            "content_block":{"type":"tool_use","id":id,"name":"read","input":input}}))
    }

    fn args(index: u32, part: &str) -> StreamEvent {
        event(json!({"type":"content_block_delta","index":index,
            "delta":{"type":"input_json_delta","partial_json":part}}))
    }

    fn stop(index: u32) -> StreamEvent {
        event(json!({"type":"content_block_stop","index":index}))
    }

    fn reason(value: Option<&str>) -> StreamEvent {
        event(
            json!({"type":"message_delta","delta":{"stop_reason":value},"usage":{"output_tokens":7}}),
        )
    }

    fn done() -> StreamEvent {
        event(json!({"type":"message_stop"}))
    }

    fn collect(events: &[StreamEvent]) -> Result<Option<Vec<AssistantEvent>>> {
        let mut turn = PendingBlocks::default();
        for next in events {
            turn.push(next)?;
        }
        turn.finish()
    }

    #[test]
    fn interleaved_calls_keep_indices_ids_and_arguments_in_message_order() {
        let turn = collect(&[
            tool(2, "second", json!({})),
            args(2, r#"{"path":"b"#),
            tool(1, "first", json!({})),
            args(1, r#"{"path":"a"#),
            args(2, r#".txt"}"#),
            stop(2),
            args(1, r#".rs"}"#),
            stop(1),
            reason(Some("tool_use")),
            done(),
        ])
        .unwrap()
        .unwrap();
        assert!(matches!(&turn[..], [
            AssistantEvent::ToolUse{id:a,input:arg_a,..},
            AssistantEvent::ToolUse{id:b,input:arg_b,..},
            AssistantEvent::Usage(usage), AssistantEvent::MessageStop,
        ] if a=="first" && arg_a==r#"{"path":"a.rs"}"# && b=="second" && arg_b==r#"{"path":"b.txt"}"# && usage.output_tokens==7));
    }

    #[test]
    fn either_an_initial_object_or_fragmented_arguments_are_allowed() {
        let turn = collect(&[
            tool(0, "empty", json!({})),
            stop(0),
            tool(1, "full", json!({"n":1})),
            stop(1),
            tool(2, "streamed", json!({})),
            args(2, "{}"),
            stop(2),
            reason(Some("tool_use")),
            done(),
        ])
        .unwrap()
        .unwrap();
        assert!(matches!(&turn[0],AssistantEvent::ToolUse{input,..} if input=="{}"));
        assert!(matches!(&turn[1],AssistantEvent::ToolUse{input,..} if input==r#"{"n":1}"#));
        assert!(matches!(&turn[2],AssistantEvent::ToolUse{input,..} if input=="{}"));
    }

    #[test]
    fn refuses_all_tools_if_one_call_is_malformed() {
        for invalid in ["", " ", "[]", "null", "42", r#"{"unfinished":"#, "{}{}"] {
            let result = collect(&[
                tool(0, "ok", json!({})),
                stop(0),
                tool(1, "broken", json!({})),
                args(1, invalid),
                stop(1),
                reason(Some("tool_use")),
                done(),
            ]);
            assert!(result.is_err());
        }
        for invalid in [
            tool(1, "a", json!({})),
            tool(1, "", json!({})),
            tool(1, "bad id", json!({})),
            tool(1, "b", json!([])),
            tool(1, "b", json!(null)),
        ] {
            assert!(collect(&[
                tool(0, "a", json!({})),
                stop(0),
                invalid,
                stop(1),
                reason(Some("tool_use")),
                done()
            ])
            .is_err());
        }
    }

    #[test]
    fn tool_calls_require_block_stop_terminal_reason_and_message_stop() {
        let start = tool(0, "t", json!({}));
        let complete = [
            start.clone(),
            args(0, "{}"),
            stop(0),
            reason(Some("tool_use")),
            done(),
        ];
        for len in 1..complete.len() {
            assert!(collect(&complete[..len]).is_err());
        }
        for invalid in [
            None,
            Some("length"),
            Some("max_tokens"),
            Some("content_filter"),
            Some("end_turn"),
            Some("unknown"),
        ] {
            assert!(collect(&[start.clone(), stop(0), reason(invalid), done()]).is_err());
        }
        assert!(collect(&[start, reason(Some("tool_use")), done()]).is_err());
        assert!(collect(&[reason(Some("tool_use")), done()]).is_err());
    }

    #[test]
    fn content_blocks_reject_ownership_changes_and_late_deltas() {
        let start = tool(0, "a", json!({}));
        for invalid in [
            vec![args(1, "{}")],
            vec![start.clone(), args(1, "{}")],
            vec![start.clone(), stop(1)],
            vec![start.clone(), stop(0), args(0, "{}")],
            vec![start.clone(), stop(0), stop(0)],
            vec![start.clone(), stop(0), tool(0, "b", json!({}))],
            vec![tool(0, "a", json!({"x":1})), args(0, "{}")],
            vec![
                start.clone(),
                event(
                    json!({"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"bad"}}),
                ),
            ],
            vec![
                start.clone(),
                stop(0),
                reason(Some("end_turn")),
                reason(Some("tool_use")),
            ],
            vec![start, stop(0), reason(Some("tool_use")), done(), done()],
        ] {
            assert!(collect(&invalid).is_err());
        }
    }

    #[test]
    fn incomplete_native_reply_marks_partial_text_and_complete_replies_stay_unchanged() {
        for stop_reason in [
            "max_tokens",
            "length",
            "content_filter",
            "model_context_window_exceeded",
            "end_turn",
        ] {
            let stream = [
                event(
                    json!({"type":"content_block_start","index":0,"content_block":{"type":"text","text":"kept"}}),
                ),
                stop(0),
                reason(Some(stop_reason)),
                done(),
            ];
            let result = collect(&stream).unwrap().unwrap();
            assert!(matches!(&result[0], AssistantEvent::TextDelta(text) if text == "kept"));
            let marker = result.iter().find_map(|event| match event {
                AssistantEvent::Incomplete { reason } => Some(reason.as_str()),
                _ => None,
            });
            assert_eq!(marker, (stop_reason != "end_turn").then_some(stop_reason));
        }
    }

    #[test]
    fn truncated_text_survives_without_inventing_a_tool_or_retry() {
        let text = event(
            json!({"type":"content_block_start","index":1,"content_block":{"type":"text","text":"hello"}}),
        );
        assert!(matches!(collect(&[text]).unwrap().unwrap().as_slice(),
            [AssistantEvent::TextDelta(text),AssistantEvent::MessageStop] if text=="hello"));
        assert!(collect(&[]).unwrap().is_none());
    }

    #[test]
    fn thinking_text_and_tool_blocks_are_isolated() {
        let stream = [
            event(
                json!({"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":"A"}}),
            ),
            tool(2, "call", json!({})),
            event(
                json!({"type":"content_block_start","index":1,"content_block":{"type":"text","text":"T"}}),
            ),
            event(
                json!({"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"B"}}),
            ),
            event(
                json!({"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"sig"}}),
            ),
            stop(1),
            args(2, "{}"),
            stop(0),
            stop(2),
            reason(Some("tool_use")),
            done(),
        ];
        let result = collect(&stream).unwrap().unwrap();
        assert!(
            matches!(&result[0], AssistantEvent::Thinking {thinking,signature} if thinking=="AB" && signature.as_deref()==Some("sig"))
        );
        assert!(matches!(&result[1], AssistantEvent::TextDelta(text) if text=="T"));
        assert!(matches!(&result[2], AssistantEvent::ToolUse{id,..} if id=="call"));
    }

    #[test]
    fn anthropic_sse_split_at_every_byte_preserves_tool_arguments_and_usage() {
        let payload = [
            json!({"type":"message_start","message":{"id":"m","type":"message","role":"assistant","model":"offline","content":[],"usage":{"input_tokens":8,"cache_read_input_tokens":3}}}),
            json!({"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"a","name":"read","input":{}}}),
            json!({"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\"path\":\""}}),
            json!({"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"тест.rs\"}"}}),
            json!({"type":"content_block_stop","index":0}),
            json!({"type":"message_delta","delta":{},"usage":{"output_tokens":2}}),
            json!({"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":5}}),
            json!({"type":"message_stop"}),
        ];
        let mut parser = crate::SseParser::new();
        let mut events = Vec::new();
        for entry in payload {
            let frame = format!(
                "event: {}\r\ndata: {entry}\r\n\r\n",
                entry["type"].as_str().unwrap()
            );
            for byte in frame.as_bytes() {
                events.extend(parser.push(&[*byte]).unwrap());
            }
        }
        events.extend(parser.finish().unwrap());
        assert!(collect(&events[..events.len() - 1]).is_err());
        let turn = collect(&events).unwrap().unwrap();
        assert!(matches!(&turn[..], [
            AssistantEvent::ToolUse{id,input,..},AssistantEvent::Usage(usage),AssistantEvent::MessageStop,
        ] if id=="a" && input==r#"{"path":"тест.rs"}"# && usage.input_tokens==8 && usage.cache_read_input_tokens==3 && usage.output_tokens==5));
    }
}
