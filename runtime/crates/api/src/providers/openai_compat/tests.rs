//! Contract tests over wire-like fragments, with no external API calls.
use super::{normalize_response, OpenAiSseParser, StreamState};
use crate::error::ApiError;
use crate::types::{ContentBlockDelta, OutputContentBlock, StreamEvent};
use crate::PendingBlocks;
use serde_json::{json, Value};

fn ingest(state: &mut StreamState, choices: Value) -> Result<Vec<StreamEvent>, ApiError> {
    state.ingest_chunk(serde_json::from_value(json!({"choices":choices})).unwrap())
}

fn tool(index: u32, id: &str, name: &str, arguments: &str) -> Value {
    json!({"index":index, "id":id, "function":{"name":name, "arguments":arguments}})
}

#[test]
fn interleaved_thinking_does_not_change_indices_or_join_answers() {
    let mut state = StreamState::new("fixture".into());
    let mut events = Vec::new();
    for delta in [
        json!({"content":"pre"}),
        json!({"reasoning_content":"scratch"}),
        json!({"content":"post"}),
        json!({"tool_calls":[tool(15,"late","lookup","{\"city\":\"Pa"),tool(4,"","read","{")]}),
        json!({"thinking":{"content":"more"}}),
        json!({"tool_calls":[{"index":4,"id":"early","function":{"arguments":"}"}},{"index":15,"function":{"arguments":"ris\"}"}}]}),
    ] {
        events.extend(
            ingest(
                &mut state,
                json!([
                    {"index":1,"delta":{"content":"irrelevant"},"finish_reason":"stop"},
                    {"index":0,"delta":delta}
                ]),
            )
            .unwrap(),
        );
    }
    assert!(events
        .iter()
        .all(|e| !matches!(e,StreamEvent::ContentBlockStart(s)
        if matches!(s.content_block, OutputContentBlock::ToolUse{..}))));
    events.extend(
        ingest(
            &mut state,
            json!([{"index":0,"delta":{},"finish_reason":"tool_calls"}]),
        )
        .unwrap(),
    );
    events.extend(state.finish().unwrap());
    let mut indices = Vec::new();
    let mut arguments = Vec::new();
    let mut turn = PendingBlocks::default();
    for event in &events {
        turn.push(event).unwrap();
        match event {
            StreamEvent::ContentBlockStart(start) => {
                indices.push(start.index);
                if let OutputContentBlock::ToolUse { id, .. } = &start.content_block {
                    assert_eq!(id, if start.index == 4 { "early" } else { "late" });
                }
            }
            StreamEvent::ContentBlockDelta(d) => {
                if let ContentBlockDelta::InputJsonDelta { partial_json } = &d.delta {
                    arguments.push((d.index, partial_json.as_str()));
                }
            }
            _ => (),
        }
    }
    assert_eq!(indices, [0, 1, 2, 3, 4, 5]);
    assert_eq!(arguments, [(4, "{}"), (5, r#"{"city":"Paris"}"#)]);
    assert!(turn.finish().unwrap().is_some());
}

#[test]
fn ambiguous_choices_never_enter_a_turn() {
    for choices in [
        json!([{"index":0,"delta":{}},{"index":0,"delta":{}}]),
        json!([{"delta":{}},{"index":1,"delta":{}}]),
    ] {
        let mut state = StreamState::new("fixture".into());
        assert!(ingest(&mut state, choices).is_err());
    }
}

#[test]
fn cannot_reassign_tool_identity_or_merge_unindexed_calls() {
    for next in [
        tool(0, "x", "read", "}"),
        tool(0, "a", "other", "}"),
        json!({"function":{"arguments":"}"}}),
    ] {
        let mut state = StreamState::new("fixture".into());
        ingest(
            &mut state,
            json!([{"delta":{"tool_calls":[tool(0,"a","read","{"),tool(1,"b","read","{}")]}}]),
        )
        .unwrap();
        assert!(ingest(&mut state, json!([{"delta":{"tool_calls":[next]}}])).is_err());
    }
}

#[test]
fn malformed_member_rejects_the_whole_group() {
    for bad in [
        tool(0, "other", "read", "{}"),
        tool(2, "a", "read", "{}"),
        tool(2, "", "read", "{}"),
        tool(2, "b", "", "{}"),
        tool(2, "b", "read", ""),
        tool(2, "b", "read", "true"),
        tool(2, "b", "read", "{}{}"),
        tool(2, "b", "read", "{"),
    ] {
        let mut state = StreamState::new("fixture".into());
        assert!(ingest(&mut state,json!([{"delta":{"tool_calls":[tool(0,"a","read","{}"),bad]},"finish_reason":"tool_calls"}])).is_err());
    }
    let mut state = StreamState::new("fixture".into());
    assert!(ingest(
        &mut state,
        json!([{"delta":{},"finish_reason":"tool_calls"}])
    )
    .is_err());
}

#[test]
fn eof_or_length_never_confirms_tool_use() {
    for reason in [None, Some("length"), Some("content_filter")] {
        let mut state = StreamState::new("fixture".into());
        let mut events = ingest(
            &mut state,
            json!([{"delta":{"tool_calls":[tool(0,"a","read","{}")]},"finish_reason":reason}]),
        )
        .unwrap();
        if reason.is_none() {
            assert!(state.finish().is_err());
        } else {
            events.extend(state.finish().unwrap());
        }
        assert!(events
            .iter()
            .all(|e| !matches!(e, StreamEvent::ContentBlockStart(_))));
    }
}

#[test]
fn non_streaming_responses_select_zero_and_validate_tools() {
    let normalize = |choices: Value| {
        normalize_response(
            "fixture",
            serde_json::from_value(json!({"model":"fixture","choices":choices})).unwrap(),
        )
    };
    let other = json!({"index":1,"message":{"role":"assistant","content":"discard"}});
    let zero = json!({"index":0,"message":{"role":"assistant","content":"keep","tool_calls":null},"finish_reason":"stop"});
    let message = normalize(json!([other, zero])).unwrap();
    assert!(matches!(&message.content[..],[OutputContentBlock::Text{text}] if text=="keep"));
    assert!(normalize(json!([other])).is_err());
    let read = tool(0, "a", "read", "{}");
    for (tools, reason) in [
        (json!([read, read]), "tool_calls"),
        (json!([read]), "length"),
        (json!([]), "tool_calls"),
        (json!([tool(2, "a", "read", "[]")]), "tool_calls"),
    ] {
        assert!(normalize(
            json!([{"message":{"role":"assistant","tool_calls":tools},"finish_reason":reason}])
        )
        .is_err());
    }
    assert!(normalize(
        json!([{"message":{"role":"assistant","tool_calls":[read]},"finish_reason":"tool_calls"}])
    )
    .is_ok());
}

#[test]
fn provider_error_follows_valid_prefix_at_every_http_split() {
    let bytes = concat!(
        "data: {\"choices\":[{\"delta\":{\"content\":\"🛰\"}}]}\r\n\r\n",
        "data: {\"error\":{\"code\":429,\"message\":\"busy\"}}\n\n",
        "data: [DONE]\n\n"
    )
    .as_bytes();
    for split in 0..=bytes.len() {
        let mut parser = OpenAiSseParser::with_context("local", "fixture");
        let mut count = 0;
        let result = (|| -> Result<(), ApiError> {
            for part in [&bytes[..split], &bytes[split..]] {
                count += parser.push(part)?.len();
            }
            count += parser.finish()?.len();
            Ok(())
        })();
        assert_eq!(count, 1, "split {split}");
        assert!(matches!(result,Err(ApiError::Api{status,..}) if status.as_u16()==429));
    }
}
