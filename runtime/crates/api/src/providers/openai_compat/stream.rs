//! Translate one OpenAI choice into ordered content blocks. Provider tool
//! indices identify streams of argument fragments, never output block indices.
//! Release a tool group only when the provider confirms the entire group.

use std::collections::{BTreeMap, HashSet};

use serde_json::json;

use crate::error::ApiError;
use crate::types::{
    ContentBlockDelta, ContentBlockDeltaEvent, ContentBlockStartEvent, ContentBlockStopEvent,
    MessageDelta, MessageDeltaEvent, MessageResponse, MessageStartEvent, MessageStopEvent,
    OutputContentBlock, StreamEvent, Usage,
};

use super::{
    first_choice, normalize_finish_reason, parse_tool_arguments, validate_tool_identity,
    ChatCompletionChunk, ChunkDelta, DeltaToolCall,
};

#[derive(Debug, Default)]
pub(super) struct StreamState {
    model: String,
    message_started: bool,
    finished: bool,
    stop_reason: Option<String>,
    usage: Usage,
    next_block: u32,
    text: Option<u32>,
    thinking: Option<u32>,
    tools: BTreeMap<u32, ToolFragments>,
}

impl StreamState {
    pub(super) fn new(model: String) -> Self {
        Self {
            model,
            ..Self::default()
        }
    }

    fn allocate(&mut self) -> Result<u32, ApiError> {
        let index = self.next_block;
        self.next_block = index
            .checked_add(1)
            .ok_or(ApiError::InvalidSseFrame("content block index overflow"))?;
        Ok(index)
    }

    pub(super) fn ingest_chunk(
        &mut self,
        chunk: ChatCompletionChunk,
    ) -> Result<Vec<StreamEvent>, ApiError> {
        if self.finished {
            return Err(ApiError::InvalidSseFrame("chunk after message end"));
        }
        let mut events = Vec::new();
        if !self.message_started {
            self.message_started = true;
            events.push(StreamEvent::MessageStart(MessageStartEvent {
                message: MessageResponse {
                    id: chunk.id,
                    kind: "message".into(),
                    role: "assistant".into(),
                    content: Vec::new(),
                    model: chunk.model.unwrap_or_else(|| self.model.clone()),
                    stop_reason: None,
                    stop_sequence: None,
                    usage: Usage::default(),
                    request_id: None,
                },
            }));
        }
        if let Some(usage) = chunk.usage {
            self.usage.input_tokens = self.usage.input_tokens.max(usage.prompt_tokens);
            self.usage.output_tokens = self.usage.output_tokens.max(usage.completion_tokens);
        }
        if let Some(choice) = first_choice(chunk.choices, |choice| choice.index)? {
            self.accept_delta(choice.delta, &mut events)?;
            if let Some(reason) = choice.finish_reason {
                self.accept_reason(&reason, &mut events)?;
            }
        }
        Ok(events)
    }

    fn accept_delta(
        &mut self,
        delta: ChunkDelta,
        events: &mut Vec<StreamEvent>,
    ) -> Result<(), ApiError> {
        let thinking = delta
            .reasoning_content
            .filter(|s| !s.is_empty())
            .or_else(|| delta.reasoning.filter(|s| !s.is_empty()))
            .or_else(|| {
                delta
                    .thinking
                    .and_then(|t| t.content)
                    .filter(|s| !s.is_empty())
            });
        let content = delta.content.filter(|s| !s.is_empty());
        if thinking.is_none() && content.is_none() && delta.tool_calls.is_empty() {
            return Ok(());
        }
        if self.stop_reason.is_some() {
            return Err(ApiError::InvalidSseFrame("content after terminal reason"));
        }
        if let Some(thinking) = thinking {
            // Some models interleave thinking and visible text. Close the prior
            // block and allocate a fresh index even when its kind recurs later.
            close(&mut self.text, events);
            let index = if let Some(index) = self.thinking {
                index
            } else {
                let index = self.allocate()?;
                self.thinking = Some(index);
                events.push(StreamEvent::ContentBlockStart(ContentBlockStartEvent {
                    index,
                    content_block: OutputContentBlock::Thinking {
                        thinking: String::new(),
                        signature: None,
                    },
                }));
                index
            };
            events.push(StreamEvent::ContentBlockDelta(ContentBlockDeltaEvent {
                index,
                delta: ContentBlockDelta::ThinkingDelta { thinking },
            }));
        }
        if let Some(text) = content {
            close(&mut self.thinking, events);
            let index = if let Some(index) = self.text {
                index
            } else {
                let index = self.allocate()?;
                self.text = Some(index);
                events.push(StreamEvent::ContentBlockStart(ContentBlockStartEvent {
                    index,
                    content_block: OutputContentBlock::Text {
                        text: String::new(),
                    },
                }));
                index
            };
            events.push(StreamEvent::ContentBlockDelta(ContentBlockDeltaEvent {
                index,
                delta: ContentBlockDelta::TextDelta { text },
            }));
        }
        if !delta.tool_calls.is_empty() {
            close(&mut self.thinking, events);
            self.collect_tools(delta.tool_calls)?;
        }
        Ok(())
    }

    fn collect_tools(&mut self, calls: Vec<DeltaToolCall>) -> Result<(), ApiError> {
        let unambiguous = calls.len() == 1 && self.tools.keys().all(|index| *index == 0);
        let mut seen = HashSet::new();
        for call in calls {
            let index = match call.index {
                Some(index) => index,
                None if unambiguous => 0,
                None => return Err(ApiError::InvalidSseFrame("ambiguous tool index")),
            };
            if !seen.insert(index) {
                return Err(ApiError::InvalidSseFrame(
                    "duplicate tool index in one delta",
                ));
            }
            self.tools.entry(index).or_default().append(call)?;
        }
        Ok(())
    }

    fn accept_reason(
        &mut self,
        reason: &str,
        events: &mut Vec<StreamEvent>,
    ) -> Result<(), ApiError> {
        // Keep adverse terminal metadata even when a proxy appends a generic stop.
        match (self.stop_reason.as_deref(), reason) {
            (Some(_), "stop") | (Some("tool_use"), "tool_calls") => return Ok(()),
            (Some(_), "tool_calls") => {
                return Err(ApiError::InvalidSseFrame("late tool confirmation"))
            }
            (Some("end_turn" | "tool_use") | None, _) => (),
            (Some(_), _) => return Ok(()),
        }
        if reason == "tool_calls" {
            self.release_tools(events)?;
        } else if reason == "stop" && !self.tools.is_empty() {
            return Err(ApiError::InvalidSseFrame("unconfirmed tool group"));
        }
        self.stop_reason = Some(normalize_finish_reason(reason));
        Ok(())
    }

    fn release_tools(&mut self, events: &mut Vec<StreamEvent>) -> Result<(), ApiError> {
        if self.tools.is_empty() {
            return Err(ApiError::InvalidSseFrame("empty tool group"));
        }
        let mut ids = HashSet::new();
        for tool in self.tools.values() {
            validate_tool_identity(&tool.id, &tool.name, &mut ids)?;
            parse_tool_arguments(&tool.arguments)?;
        }

        let first = self.next_block;
        for tool in std::mem::take(&mut self.tools).into_values() {
            let index = self.allocate()?;
            events.push(StreamEvent::ContentBlockStart(ContentBlockStartEvent {
                index,
                content_block: OutputContentBlock::ToolUse {
                    id: tool.id,
                    name: tool.name,
                    input: json!({}),
                },
            }));
            events.push(StreamEvent::ContentBlockDelta(ContentBlockDeltaEvent {
                index,
                delta: ContentBlockDelta::InputJsonDelta {
                    partial_json: tool.arguments,
                },
            }));
        }
        for index in first..self.next_block {
            events.push(StreamEvent::ContentBlockStop(ContentBlockStopEvent {
                index,
            }));
        }
        Ok(())
    }

    pub(super) fn finish(&mut self) -> Result<Vec<StreamEvent>, ApiError> {
        if std::mem::replace(&mut self.finished, true) {
            return Ok(Vec::new());
        }
        let mut events = Vec::new();
        close(&mut self.thinking, &mut events);
        close(&mut self.text, &mut events);
        if !self.tools.is_empty() && self.stop_reason.is_none() {
            return Err(ApiError::InvalidSseFrame("truncated tool group"));
        }
        if self.message_started {
            events.push(StreamEvent::MessageDelta(MessageDeltaEvent {
                delta: MessageDelta {
                    stop_reason: self.stop_reason.take(),
                    stop_sequence: None,
                },
                usage: std::mem::take(&mut self.usage),
            }));
            events.push(StreamEvent::MessageStop(MessageStopEvent {}));
        }
        Ok(events)
    }
}

fn close(slot: &mut Option<u32>, events: &mut Vec<StreamEvent>) {
    if let Some(index) = slot.take() {
        events.push(StreamEvent::ContentBlockStop(ContentBlockStopEvent {
            index,
        }));
    }
}

#[derive(Debug, Default)]
struct ToolFragments {
    id: String,
    name: String,
    arguments: String,
}

impl ToolFragments {
    fn append(&mut self, delta: DeltaToolCall) -> Result<(), ApiError> {
        for (field, value) in [
            (&mut self.id, delta.id),
            (&mut self.name, delta.function.name),
        ] {
            if let Some(value) = value.filter(|v| !v.is_empty()) {
                if !field.is_empty() && field != &value {
                    return Err(ApiError::InvalidSseFrame(
                        "tool identity changed mid-stream",
                    ));
                }
                *field = value;
            }
        }
        if let Some(arguments) = delta.function.arguments {
            self.arguments.push_str(&arguments);
        }
        Ok(())
    }
}
