from typing import Union, List, Dict, Any, Optional
import asyncio
import json
from loguru import logger
import numpy as np

from .conversation_utils import (
    create_batch_input,
    process_agent_output,
    send_conversation_start_signals,
    process_user_input,
    finalize_conversation_turn,
    cleanup_conversation,
    EMOJI_LIST,
)
from .types import WebSocketSend
from .tts_manager import TTSTaskManager
from ..chat_history_manager import HistoryStorageError, is_current_history_tail, store_message
from ..service_context import ServiceContext
from ..ac1_generation import current_turn, turn_scope, GenerationError, NormalRetry
from ..ac1_session_memory import settings
from ..ac1_transcript import add_entry, summarize
from ..ac1_budget import BudgetError
from ..ac1_auto_memory import cancel_reflection, schedule_reflection
from ..ac1_web_search import web_search_active

# Import necessary types from agent outputs
from ..agent.output_types import SentenceOutput, AudioOutput


async def _process_single_conversation(
    context: ServiceContext,
    websocket_send: WebSocketSend,
    client_uid: str,
    user_input: Union[str, np.ndarray],
    images: Optional[List[Dict[str, Any]]] = None,
    session_emoji: str = np.random.choice(EMOJI_LIST),
    metadata: Optional[Dict[str, Any]] = None,
) -> str:
    """Process a single-user conversation turn

    Args:
        context: Service context containing all configurations and engines
        websocket_send: WebSocket send function
        client_uid: Client unique identifier
        user_input: Text or audio input from user
        images: Optional list of image data
        session_emoji: Emoji identifier for the conversation
        metadata: Optional metadata for special processing flags

    Returns:
        str: Complete response text
    """
    # Create TTSTaskManager for this conversation
    tts_manager = TTSTaskManager()
    full_response = ""  # Initialize full_response here

    try:
        turn = current_turn()
        retry_source = turn.retrying_normal if turn else None
        if retry_source:
            if (context.history_uid != retry_source.history_uid
                    or settings(context)["revision"] != retry_source.memory_policy_revision
                    or not is_current_history_tail(context.character_config.conf_uid, retry_source.history_uid, retry_source.history_tail)):
                raise GenerationError("NORMAL_RETRY_UNAVAILABLE")
            context.agent_engine._memory = retry_source.prior_messages.copy()

        # Yield local GPU immediately if a background style/memory reflection is running.
        await cancel_reflection(context)

        # Send initial signals
        await send_conversation_start_signals(websocket_send)
        logger.info(f"New Conversation Chain {session_emoji} started!")

        # Process user input
        input_text = await process_user_input(
            user_input, context.asr_engine, websocket_send
        )

        metadata = metadata or {}
        retrying = retry_source is not None
        web_enabled, web_explicit = (False, False) if retrying else await web_search_active(
            input_text, turn, allow_automatic=not images and not (
                metadata.get('proactive_speak') or metadata.get('skip_memory') or metadata.get('skip_history')))
        if turn:
            turn.web_search_enabled = web_enabled
            turn.web_search_explicit = web_explicit
        is_web_search = False
        metadata = {**metadata, '_ac1_web_search': (None, False)}
        user_entry = None
        if turn:
            await turn.ensure_current()
            if not is_web_search and not retrying:
                user_entry = await add_entry(context, turn, "user", input_text)

        # Create batch input
        batch_input = create_batch_input(
            input_text=input_text,
            images=images,
            from_name=context.character_config.human_name,
            metadata=metadata,
        )

        # Store user message (check if we should skip storing to history)
        skip_history = metadata.get("skip_history", False)
        if context.history_uid and not skip_history and not retrying:
            user_row = store_message(
                conf_uid=context.character_config.conf_uid,
                history_uid=context.history_uid,
                role="human",
                content=input_text,
                name=context.character_config.human_name,
                replay=not (is_web_search or images or metadata.get("skip_memory")),
            )
            if (turn and turn.mode == "deep" and turn.desktop_authorized and user_row and user_entry
                    and isinstance(user_input, str) and input_text.strip() and not images and not is_web_search):
                turn.normal_retry = NormalRetry(context.history_uid, settings(context)["revision"],
                                               input_text, user_row, memory_tokens=turn.profile["memory_tokens"])

        if skip_history:
            logger.debug("Skipping history storage for this turn")

        logger.info("Received user input ({} characters)", len(input_text))
        if images:
            logger.info(f"With {len(images)} images")

        try:
            # agent.chat yields Union[SentenceOutput, Dict[str, Any]]
            agent_output_stream = context.agent_engine.chat(batch_input)

            async for output_item in agent_output_stream:
                if (
                    isinstance(output_item, dict)
                    and output_item.get("type") in {"tool_call_status", "model_generation_stats"}
                ):
                    # Handle tool status event: send WebSocket message
                    output_item["name"] = context.character_config.character_name
                    logger.debug("Sending status (type={}, state={})", output_item.get("type"), output_item.get("status"))

                    await websocket_send(json.dumps(output_item))

                elif isinstance(output_item, (SentenceOutput, AudioOutput)):
                    # Handle SentenceOutput or AudioOutput
                    response_part = await process_agent_output(
                        output=output_item,
                        character_config=context.character_config,
                        live2d_model=context.live2d_model,
                        tts_engine=context.tts_engine,
                        websocket_send=websocket_send,  # Pass websocket_send for audio/tts messages
                        tts_manager=tts_manager,
                        translate_engine=context.translate_engine,
                    )
                    # Ensure response_part is treated as a string before concatenation
                    response_part_str = (
                        str(response_part) if response_part is not None else ""
                    )
                    full_response += response_part_str  # Accumulate text response
                else:
                    logger.warning(
                        f"Received unexpected item type from agent chat stream: {type(output_item)}"
                    )
                    logger.debug(f"Unexpected item content: {output_item}")

        except BudgetError as error:
            if turn:
                turn.budget_failure = error.details
            raise GenerationError(str(error)) from None
        except GenerationError:
            raise
        except Exception:
            raise GenerationError("AGENT_STREAM_ERROR") from None
        # --- End processing agent response ---

        if turn:
            await turn.ensure_current()
        retry_source = turn.normal_retry if turn else None
        retryable_partial = (retry_source is not None and retry_source.prior_messages is not None
                             and turn.completion_state == "budget_exceeded")
        if context.history_uid and full_response and not skip_history:
            assistant_row = store_message(
                conf_uid=context.character_config.conf_uid,
                history_uid=context.history_uid,
                role="ai",
                content=full_response,
                name=context.character_config.character_name,
                avatar=context.character_config.avatar,
                replay=bool(turn and getattr(turn, "history_reply_replayable", False)
                            and turn.final_content_seen and turn.completion_state == "completed"
                            and not (is_web_search or retryable_partial or images or metadata.get("skip_memory"))),
            )
            if retryable_partial and assistant_row:
                retry_source.history_tail = assistant_row
            logger.info("Stored assistant response ({} characters)", len(full_response))

        # The final text is already known. Commit it before waiting for the
        # voice queue or playback ACK, which may outlive the window.
        await finalize_conversation_turn(
            tts_manager=tts_manager,
            websocket_send=websocket_send,
            client_uid=client_uid,
        )

        if turn:
            await turn.ensure_current()
            if not is_web_search and not retryable_partial:
                await add_entry(context, turn, "assistant", full_response)
            if (user_entry and full_response and turn.final_content_seen and turn.completion_state == "completed"
                    and not images and not skip_history and not metadata.get("skip_memory")
                    and not metadata.get("proactive_speak")):
                turn._ac1_reflect_payload = (input_text, full_response)
        return full_response  # Return accumulated full_response

    except asyncio.CancelledError:
        logger.info(f"🤡👍 Conversation {session_emoji} cancelled because interrupted.")
        raise
    except GenerationError:
        raise
    except HistoryStorageError:
        raise GenerationError("HISTORY_STORAGE_ERROR") from None
    except Exception:
        raise GenerationError("CONVERSATION_ERROR") from None
    finally:
        pending = list(tts_manager.task_list)
        if tts_manager._sender_task:
            pending.append(tts_manager._sender_task)
        cleanup_conversation(tts_manager, session_emoji)
        if pending:
            await asyncio.gather(*pending, return_exceptions=True)


async def process_single_conversation(context, websocket_send, client_uid, user_input,
                                      images=None, session_emoji="", metadata=None):
    turn = (metadata or {}).get("_mt1_turn")
    if turn is None:
        return await _process_single_conversation(context, websocket_send, client_uid,
            user_input, images, session_emoji, metadata)
    original_send = websocket_send
    async def guarded_send(serial):
        await turn.ensure_current()
        payload = json.loads(serial)
        payload.update(turn.identity())
        await original_send(json.dumps(payload, ensure_ascii=False))
    turn.sender = original_send
    parent = asyncio.current_task()
    async def watch_revision():
        try:
            while True:
                await asyncio.sleep(0.25)
                await turn.ensure_current()
        except GenerationError as error:
            turn.cancel_reason = error.code
            if not parent.cancelling():
                parent.cancel()
    watcher = None
    result = ""
    terminal = "completed"
    error_code = None
    with turn_scope(turn):
        try:
            await turn.stage("preparing")
            watcher = asyncio.create_task(watch_revision())
            async with asyncio.timeout(turn.profile["deadline_seconds"]):
                if turn.mode == "summary":
                    await guarded_send(json.dumps({"type":"control","text":"conversation-chain-start"}))
                    result = await summarize(context, turn, metadata["_mt1_summary_ids"])
                    await guarded_send(json.dumps({"type":"control","text":"conversation-chain-end"}))
                else:
                    result = await _process_single_conversation(context, guarded_send, client_uid,
                        user_input, images, session_emoji, metadata)
            await turn.ensure_current()
            terminal = turn.completion_state
        except (asyncio.CancelledError, TimeoutError, GenerationError, BudgetError) as error:
            if isinstance(error, BudgetError):
                turn.budget_failure = error.details
            error_code = turn.cancel_reason or (error.code if isinstance(error, GenerationError) else str(error) if isinstance(error, BudgetError) else
                "GENERATION_TIMEOUT" if isinstance(error, TimeoutError) else "USER_CANCELLED")
            context.agent_engine._memory = []
            terminal = "cancelled" if error_code in {"USER_CANCELLED","MEMORY_REVISION_CHANGED","CLIENT_DISCONNECTED","SESSION_MEMORY_CHANGED"} else "timeout" if error_code == "GENERATION_TIMEOUT" else "budget_exceeded" if "BUDGET" in error_code or "ROUND_LIMIT" in error_code else "error"
        except Exception:
            context.agent_engine._memory = []
            error_code, terminal = "CONVERSATION_ERROR", "error"
        finally:
            if watcher:
                watcher.cancel()
                await asyncio.gather(watcher, return_exceptions=True)
            # The native HTTP stream, tool iterator and reaped TTS workers have
            # ended before publishing a terminal state that permits a new send.
            turn.close()
        source = turn.normal_retry
        can_retry = (
            source is not None and source.prior_messages is not None
            and (terminal == "budget_exceeded" or terminal == "timeout" and not turn.final_content_seen)
            and context.history_uid == source.history_uid
            and settings(context)["revision"] == source.memory_policy_revision
            and is_current_history_tail(context.character_config.conf_uid, source.history_uid, source.history_tail)
        )
        if not can_retry:
            turn.normal_retry = None
        reason_code = error_code
        if terminal == "budget_exceeded" and reason_code is None:
            reason_code = "GENERATION_OUTPUT_BUDGET_EXCEEDED"
        try:
            if error_code:
                if error_code == "MEMORY_REVISION_CHANGED":
                    await turn.emit({"type":"memory-invalidated","reason_code":error_code})
                await turn.emit({"type":"interrupt-signal","text":"conversation-interrupted"})
                await turn.emit({"type":"error","message":error_code})
                await turn.emit({"type":"control","text":"conversation-chain-end"})
            await turn.stage(terminal, reason_code=reason_code, normal_retry_available=can_retry)
        except GenerationError:
            pass  # Disconnected clients cannot receive cleanup diagnostics.
        reflect_payload = getattr(turn, "_ac1_reflect_payload", None)
        if terminal == "completed" and turn.mode != "summary" and reflect_payload is not None:
            schedule_reflection(context, turn, reflect_payload[0], reflect_payload[1])
    return result
