from typing import Dict, List, Optional, Callable, TypedDict
from fastapi import WebSocket, WebSocketDisconnect
import asyncio
import json
import re
from uuid import uuid4
from enum import Enum
import numpy as np
from loguru import logger

from .service_context import ServiceContext
from .chat_group import (
    ChatGroupManager,
    handle_group_operation,
    handle_client_disconnect,
    broadcast_to_group,
)
from .message_handler import message_handler
from .ac1_generation import request_identity, GenerationError
from .utils.stream_audio import prepare_audio_payload
from .chat_history_manager import (
    HistoryStorageError,
    create_new_history,
    get_history,
    delete_history,
    get_history_list,
    get_metadata,
    is_current_history_tail,
    persistence_enabled,
)
from .config_manager.utils import scan_config_alts_directory, scan_bg_directory
from .conversations.conversation_handler import (
    handle_conversation_trigger,
    handle_group_interrupt,
    handle_individual_interrupt,
)


class MessageType(Enum):
    """Enum for WebSocket message types"""

    GROUP = ["add-client-to-group", "remove-client-from-group"]
    HISTORY = [
        "fetch-history-list",
        "fetch-and-set-history",
        "create-new-history",
        "delete-history",
    ]
    CONVERSATION = ["mic-audio-end", "text-input", "ai-speak-signal"]
    CONFIG = ["fetch-configs", "switch-config"]
    CONTROL = ["interrupt-signal", "audio-play-start"]
    DATA = ["mic-audio-data"]


class WSMessage(TypedDict, total=False):
    """Type definition for WebSocket messages"""

    type: str
    action: Optional[str]
    text: Optional[str]
    audio: Optional[List[float]]
    images: Optional[List[str]]
    history_uid: Optional[str]
    file: Optional[str]
    display_text: Optional[dict]


class WebSocketHandler:
    """Handles WebSocket connections and message routing"""

    def __init__(self, default_context_cache: ServiceContext):
        """Initialize the WebSocket handler with default context"""
        self.client_connections: Dict[str, WebSocket] = {}
        self.client_contexts: Dict[str, ServiceContext] = {}
        self.chat_group_manager = ChatGroupManager()
        self.current_conversation_tasks: Dict[str, Optional[asyncio.Task]] = {}
        self.default_context_cache = default_context_cache
        self.received_data_buffers: Dict[str, np.ndarray] = {}
        self.current_turns = {}
        self.seen_request_ids = {}
        self._revision_task = None
        self._last_memory_revision = None

        # Message handlers mapping
        self._message_handlers = self._init_message_handlers()

    def _init_message_handlers(self) -> Dict[str, Callable]:
        """Initialize message type to handler mapping"""
        return {


            "request-group-info": self._handle_group_info,
            "fetch-history-list": self._handle_history_list_request,
            "fetch-and-set-history": self._handle_fetch_history,
            "create-new-history": self._handle_create_history,
            "delete-history": self._handle_delete_history,
            "interrupt-signal": self._handle_interrupt,
            "mic-audio-data": self._handle_audio_data,
            "mic-audio-end": self._handle_conversation_trigger,
            "raw-audio-data": self._handle_raw_audio_data,
            "text-input": self._handle_conversation_trigger,
            "retry-normal": self._handle_normal_retry,
            "summary-input": self._handle_conversation_trigger,
            "remember-input": self._handle_remember_input,
            "session-memory-settings": self._handle_session_memory_settings,
            "character-model": self._handle_character_model,
            "ai-speak-signal": self._handle_conversation_trigger,
            "fetch-configs": self._handle_fetch_configs,
            "switch-config": self._handle_config_switch,
            "fetch-backgrounds": self._handle_fetch_backgrounds,
            "audio-play-start": self._handle_audio_play_start,
            "request-init-config": self._handle_init_config_request,
            "heartbeat": self._handle_heartbeat,
        }

    async def handle_new_connection(
        self, websocket: WebSocket, client_uid: str
    ) -> None:
        """
        Handle new WebSocket connection setup

        Args:
            websocket: The WebSocket connection
            client_uid: Unique identifier for the client

        Raises:
            Exception: If initialization fails
        """
        try:
            session_service_context = await self._init_service_context(
                websocket.send_text, client_uid
            )

            await self._store_client_data(
                websocket, client_uid, session_service_context
            )

            await self._send_initial_messages(
                websocket, client_uid, session_service_context
            )
            if self._revision_task is None or self._revision_task.done():
                self._revision_task = asyncio.create_task(self._monitor_memory_revision())

            logger.info(f"Connection established for client {client_uid}")

        except Exception as e:
            logger.error(
                f"Failed to initialize connection for client {client_uid}: {e}"
            )
            await self._cleanup_failed_connection(client_uid)
            raise

    async def _store_client_data(
        self,
        websocket: WebSocket,
        client_uid: str,
        session_service_context: ServiceContext,
    ):
        """Store client data and initialize group status"""
        self.client_connections[client_uid] = websocket
        self.client_contexts[client_uid] = session_service_context
        from .ac1_session_memory import reset
        session_service_context._ac1_session_id = uuid4().hex
        reset(session_service_context)
        self.received_data_buffers[client_uid] = np.array([])

        self.chat_group_manager.client_group_map[client_uid] = ""
        await self.send_group_update(websocket, client_uid)

    async def _send_initial_messages(
        self,
        websocket: WebSocket,
        client_uid: str,
        session_service_context: ServiceContext,
    ):
        """Send initial connection messages to the client"""
        await websocket.send_text(
            json.dumps({"type": "full-text", "text": "Connection established"})
        )

        await websocket.send_text(
            json.dumps(
                {
                    "type": "set-model-and-conf",
                    "model_info": session_service_context.live2d_model.model_info,
                    "conf_name": session_service_context.character_config.conf_name,
                    "conf_uid": session_service_context.character_config.conf_uid,
                    "client_uid": client_uid,
                }
            )
        )

        # Send initial group status
        await self.send_group_update(websocket, client_uid)

        # AC1 never starts the microphone on connect or reconnect.
        from .ac1_generation import feature_status
        await websocket.send_text(json.dumps({"type": "ac1-status", "asr_available": session_service_context.asr_engine is not None,
            "tts_available": not getattr(session_service_context.tts_engine, "disabled", False),
            "chat_persistence": persistence_enabled(),
            "mt1":feature_status()}))
        await self._send_session_memory_settings(websocket, session_service_context)

    async def _init_service_context(
        self, send_text: Callable, client_uid: str
    ) -> ServiceContext:
        """Initialize service context for a new session by cloning the default context"""
        session_service_context = ServiceContext()
        await session_service_context.load_cache(
            config=self.default_context_cache.config.model_copy(deep=True),
            system_config=self.default_context_cache.system_config.model_copy(
                deep=True
            ),
            character_config=self.default_context_cache.character_config.model_copy(
                deep=True
            ),
            live2d_model=self.default_context_cache.live2d_model,
            asr_engine=self.default_context_cache.asr_engine,
            tts_engine=self.default_context_cache.tts_engine,
            vad_engine=self.default_context_cache.vad_engine,
            agent_engine=self.default_context_cache.agent_engine,
            translate_engine=self.default_context_cache.translate_engine,
            mcp_server_registery=self.default_context_cache.mcp_server_registery,
            tool_adapter=self.default_context_cache.tool_adapter,
            send_text=send_text,
            client_uid=client_uid,
        )
        # Each authenticated UI connection owns independent model context and
        # tool executor; the heavyweight offline speech engines are shared.
        session_service_context.agent_engine = None
        await session_service_context.init_agent(
            session_service_context.character_config.agent_config,
            session_service_context.character_config.persona_prompt,
        )
        return session_service_context

    async def handle_websocket_communication(
        self, websocket: WebSocket, client_uid: str
    ) -> None:
        """
        Handle ongoing WebSocket communication

        Args:
            websocket: The WebSocket connection
            client_uid: Unique identifier for the client
        """
        try:
            while True:
                try:
                    data = await websocket.receive_json()
                    message_handler.handle_message(client_uid, data)
                    await self._route_message(websocket, client_uid, data)
                except WebSocketDisconnect:
                    raise
                except json.JSONDecodeError:
                    logger.error("Invalid JSON received")
                    continue
                except Exception as e:
                    logger.error(f"Error processing message: {e}")
                    await websocket.send_text(
                        json.dumps({"type": "error", "message": str(e)})
                    )
                    continue

        except WebSocketDisconnect:
            logger.info(f"Client {client_uid} disconnected")
            raise
        except Exception as e:
            logger.error(f"Fatal error in WebSocket communication: {e}")
            raise

    async def _route_message(
        self, websocket: WebSocket, client_uid: str, data: WSMessage
    ) -> None:
        """
        Route incoming message to appropriate handler

        Args:
            websocket: The WebSocket connection
            client_uid: Client identifier
            data: Message data
        """
        msg_type = data.get("type")
        if not msg_type:
            logger.warning("Message received without type")
            return

        handler = self._message_handlers.get(msg_type)
        if handler:
            try:
                await handler(websocket, client_uid, data)
            except HistoryStorageError:
                if msg_type == "retry-normal":
                    await self._reject_generation(websocket, data, "HISTORY_STORAGE_ERROR")
                else:
                    navigation = await self._history_navigation(websocket, data)
                    if navigation is not None:
                        await websocket.send_json({"type": "history-error", "error_code": "HISTORY_STORAGE_ERROR", **navigation})
        else:
            if msg_type != "frontend-playback-complete":
                logger.warning(f"Unknown message type: {msg_type}")

    async def _handle_group_operation(
        self, websocket: WebSocket, client_uid: str, data: dict
    ) -> None:
        """Handle group-related operations"""
        operation = data.get("type")
        target_uid = data.get(
            "invitee_uid" if operation == "add-client-to-group" else "target_uid"
        )

        await handle_group_operation(
            operation=operation,
            client_uid=client_uid,
            target_uid=target_uid,
            chat_group_manager=self.chat_group_manager,
            client_connections=self.client_connections,
            send_group_update=self.send_group_update,
        )

    async def handle_disconnect(self, client_uid: str) -> None:
        """Handle client disconnection"""
        group = self.chat_group_manager.get_client_group(client_uid)
        if group:
            await handle_group_interrupt(
                group_id=group.group_id,
                heard_response="",
                current_conversation_tasks=self.current_conversation_tasks,
                chat_group_manager=self.chat_group_manager,
                client_contexts=self.client_contexts,
                broadcast_to_group=self.broadcast_to_group,
            )

        await handle_client_disconnect(
            client_uid=client_uid,
            chat_group_manager=self.chat_group_manager,
            client_connections=self.client_connections,
            send_group_update=self.send_group_update,
        )

        context = self.client_contexts.get(client_uid)
        if context is not None:
            from .ac1_auto_memory import cancel_reflection_now
            cancel_reflection_now(context, reset_state=True)
        # Clean up other client data
        self.client_connections.pop(client_uid, None)
        self.client_contexts.pop(client_uid, None)
        self.received_data_buffers.pop(client_uid, None)
        if client_uid in self.current_conversation_tasks:
            task = self.current_conversation_tasks[client_uid]
            if task and not task.done():
                task.cancel()
                try:
                    await task
                except asyncio.CancelledError:
                    pass
            self.current_conversation_tasks.pop(client_uid, None)
        turn = self.current_turns.pop(client_uid, None)
        if turn:
            turn.close()
        self.seen_request_ids.pop(client_uid, None)
        if not self.client_connections and self._revision_task:
            self._revision_task.cancel()
            await asyncio.gather(self._revision_task, return_exceptions=True)
            self._revision_task = None

        # Call context close to clean up resources (e.g., MCPClient)
        if context:
            await context.close()

        logger.info(f"Client {client_uid} disconnected")
        message_handler.cleanup_client(client_uid)

    async def _monitor_memory_revision(self):
        """Metadata-only fan-out also invalidates completed Web citations."""
        from .ac1_memory_client import MemoryClient
        client = MemoryClient()
        while self.client_connections:
            try:
                revision = await client.revision()
                previous = self._last_memory_revision
                self._last_memory_revision = revision
                if previous is not None and previous != revision:
                    for turn in self.current_turns.values():
                        turn.normal_retry = None
                    for connection in list(self.client_connections.values()):
                        try:
                            await connection.send_json({"type":"memory-revision", "memory_revision":revision})
                        except Exception:
                            pass
            except GenerationError:
                pass
            await asyncio.sleep(2)

    async def _cleanup_failed_connection(self, client_uid: str) -> None:
        """Clean up failed connection data"""
        self.client_connections.pop(client_uid, None)
        self.client_contexts.pop(client_uid, None)
        self.received_data_buffers.pop(client_uid, None)
        self.chat_group_manager.client_group_map.pop(client_uid, None)

        if client_uid in self.current_conversation_tasks:
            task = self.current_conversation_tasks[client_uid]
            if task and not task.done():
                task.cancel()
            self.current_conversation_tasks.pop(client_uid, None)

        message_handler.cleanup_client(client_uid)

    async def broadcast_to_group(
        self, group_members: list[str], message: dict, exclude_uid: str = None
    ) -> None:
        """Broadcasts a message to group members"""
        await broadcast_to_group(
            group_members=group_members,
            message=message,
            client_connections=self.client_connections,
            exclude_uid=exclude_uid,
        )

    async def send_group_update(self, websocket: WebSocket, client_uid: str):
        """Sends group information to a client"""
        group = self.chat_group_manager.get_client_group(client_uid)
        if group:
            current_members = self.chat_group_manager.get_group_members(client_uid)
            await websocket.send_text(
                json.dumps(
                    {
                        "type": "group-update",
                        "members": current_members,
                        "is_owner": group.owner_uid == client_uid,
                    }
                )
            )
        else:
            await websocket.send_text(
                json.dumps(
                    {
                        "type": "group-update",
                        "members": [],
                        "is_owner": False,
                    }
                )
            )

    async def _handle_interrupt(
        self, websocket: WebSocket, client_uid: str, data: WSMessage
    ) -> None:
        """Handle conversation interruption"""
        turn = self.current_turns.get(client_uid)
        if turn and data.get("request_id") not in (None, turn.request_id):
            return
        if turn and (not turn.active or turn.cancel_reason):
            return
        if turn:
            turn.cancel_reason = "USER_CANCELLED"
        heard_response = "" if turn else data.get("text", "")
        context = self.client_contexts[client_uid]
        from .ac1_auto_memory import cancel_reflection_now
        cancel_reflection_now(context)
        group = self.chat_group_manager.get_client_group(client_uid)

        if group and len(group.members) > 1:
            await handle_group_interrupt(
                group_id=group.group_id,
                heard_response=heard_response,
                current_conversation_tasks=self.current_conversation_tasks,
                chat_group_manager=self.chat_group_manager,
                client_contexts=self.client_contexts,
                broadcast_to_group=self.broadcast_to_group,
            )
        else:
            await handle_individual_interrupt(
                client_uid=client_uid,
                current_conversation_tasks=self.current_conversation_tasks,
                context=context,
                heard_response=heard_response,
            )

    async def _send_session_memory_settings(self, websocket, context):
        from .ac1_session_memory import settings
        event = {"type": "session-memory-settings", **settings(context)}
        if callable(getattr(websocket, "send_json", None)):
            await websocket.send_json(event)
        else:
            await websocket.send_text(json.dumps(event))

    async def _handle_character_model(self, websocket, client_uid, data):
        """Lightweight session voice-overlay preference (`white-dragon` | `grok` | `gemini`).
        Shares Astra's single memory store and never clears history or alters permissions."""
        from .ac1_companion_style import validate_character_model_message
        model = validate_character_model_message(data)
        if model is None:
            return
        context = self.client_contexts.get(client_uid)
        if context is None:
            return
        context._ac1_character_model = model
        event = {"type": "character-model", "model": model}
        if callable(getattr(websocket, "send_json", None)):
            await websocket.send_json(event)
        else:
            await websocket.send_text(json.dumps(event))

    async def _handle_session_memory_settings(self, websocket, client_uid, data):
        from .ac1_session_memory import remember_history_choices, settings, validate
        context = self.client_contexts[client_uid]
        current = settings(context)
        try:
            choices = validate(data)
            if any(current[key] != value for key, value in choices.items()):
                remember_history_choices(context, choices)
        except GenerationError as error:
            await websocket.send_text(json.dumps({"type": "session-memory-settings-error",
                "error_code": error.code, "session_id": current['session_id'], "revision": current['revision']}))
            return
        if all(current[key] == value for key, value in choices.items()):
            await self._send_session_memory_settings(websocket, context)
            return
        # Publish the new generation before any await, so old emit/tool/source
        # work immediately loses its policy lease. This changes no Core setting.
        context._ac1_memory_settings = {**current, **choices, "revision": current['revision'] + 1}
        context._ac1_memory_settings_changing = True
        from .ac1_auto_memory import cancel_reflection
        await cancel_reflection(context)
        try:
            turn = self.current_turns.get(client_uid)
            if turn:
                turn.normal_retry = None
                if turn.active:
                    turn.cancel_reason = 'SESSION_MEMORY_CHANGED'
            task = self.current_conversation_tasks.get(client_uid)
            if task is not None and not task.done():
                if not task.cancelling(): task.cancel()
                # The conversation finalizer closes native inference/TTS before
                # terminal state and this ACK allow the next request to start.
                await asyncio.gather(task, return_exceptions=True)
            context.agent_engine._memory = []
            if hasattr(context.agent_engine, "_conversation_summary"):
                context.agent_engine._conversation_summary = ""
            await websocket.send_text(json.dumps({"type": "memory-invalidated",
                "reason_code": "SESSION_MEMORY_CHANGED", "session_id": current['session_id']}))
            await self._send_session_memory_settings(websocket, context)
        finally:
            context._ac1_memory_settings_changing = False

    async def _handle_history_list_request(
        self, websocket: WebSocket, client_uid: str, data: WSMessage
    ) -> None:
        """Handle request for chat history list"""
        context = self.client_contexts[client_uid]
        histories = get_history_list(context.character_config.conf_uid)
        await websocket.send_text(
            json.dumps({"type": "history-list", "histories": histories})
        )

    async def _handle_fetch_history(
        self, websocket: WebSocket, client_uid: str, data: dict
    ):
        """Handle fetching and setting specific chat history"""
        navigation = await self._history_navigation(websocket, data)
        if navigation is None:
            return
        history_uid = data.get("history_uid")
        if not isinstance(history_uid, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", history_uid):
            await websocket.send_json({"type": "history-error", "error_code": "INVALID_HISTORY_NAVIGATION", **navigation})
            return

        context = self.client_contexts[client_uid]
        metadata = get_metadata(context.character_config.conf_uid, history_uid)
        if not metadata:
            await websocket.send_json({"type": "history-error", "history_uid": history_uid, "error_code": "HISTORY_NOT_FOUND", **navigation})
            return
        await self._reset_current_transcript(websocket, client_uid, history_metadata=metadata)
        # Update history_uid in service context
        context.history_uid = history_uid
        context.agent_engine.set_memory_from_history(
            conf_uid=context.character_config.conf_uid,
            history_uid=history_uid,
        )

        messages = [
            msg
            for msg in get_history(
                context.character_config.conf_uid,
                history_uid,
            )
            if msg["role"] != "system"
        ]
        await websocket.send_text(
            json.dumps({"type": "history-data", "history_uid": history_uid, "messages": messages, **navigation})
        )

    async def _history_navigation(self, websocket, data):
        value = data.get("navigation_id")
        if value is None:
            return {}
        if not isinstance(value, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", value):
            await websocket.send_json({"type": "history-error", "error_code": "INVALID_HISTORY_NAVIGATION"})
            return None
        return {"navigation_id": value}

    async def _handle_create_history(
        self, websocket: WebSocket, client_uid: str, data: WSMessage
    ) -> None:
        """Handle creation of new chat history"""
        navigation = await self._history_navigation(websocket, data)
        if navigation is None:
            return
        context = self.client_contexts[client_uid]
        history_uid = create_new_history(context.character_config.conf_uid)
        if history_uid:
            await self._reset_current_transcript(websocket, client_uid)
            context.history_uid = history_uid
            context.agent_engine.set_memory_from_history(
                conf_uid=context.character_config.conf_uid,
                history_uid=history_uid,
            )
            await websocket.send_text(
                json.dumps(
                    {
                        "type": "new-history-created",
                        "history_uid": history_uid,
                        **navigation,
                    }
                )
            )

    async def _reset_current_transcript(self, websocket, client_uid, *, history_metadata=None):
        context = self.client_contexts[client_uid]
        from .ac1_auto_memory import cancel_reflection
        await cancel_reflection(context, reset_state=True)
        task = self.current_conversation_tasks.get(client_uid)
        if task and not task.done():
            turn = self.current_turns.get(client_uid)
            if turn:
                turn.cancel_reason = turn.cancel_reason or "USER_CANCELLED"
            if not task.cancelling():
                task.cancel()
            try:
                await task
            except asyncio.CancelledError:
                pass
        context._ac1_transcript = []
        turn = self.current_turns.get(client_uid)
        if turn:
            turn.normal_retry = None
        context.agent_engine._memory = []
        if hasattr(context.agent_engine, "clear_conversation_summary"):
            context.agent_engine.clear_conversation_summary()
        context._ac1_session_id = uuid4().hex
        await websocket.send_json({"type":"transcript-reset", "session_id":context._ac1_session_id})
        from .ac1_session_memory import reset
        reset(context, history_metadata)
        await self._send_session_memory_settings(websocket, context)

    async def _handle_delete_history(
        self, websocket: WebSocket, client_uid: str, data: dict
    ):
        """Handle deletion of chat history"""
        navigation = await self._history_navigation(websocket, data)
        if navigation is None:
            return
        history_uid = data.get("history_uid")
        if not history_uid:
            return

        context = self.client_contexts[client_uid]
        success = delete_history(
            context.character_config.conf_uid,
            history_uid,
        )
        await websocket.send_text(
            json.dumps(
                {
                    "type": "history-deleted",
                    "success": success,
                    "history_uid": history_uid,
                    **navigation,
                }
            )
        )
        if history_uid == context.history_uid:
            context.history_uid = None
            if hasattr(context.agent_engine, "clear_conversation_summary"):
                context.agent_engine.clear_conversation_summary()
            turn = self.current_turns.get(client_uid)
            if turn:
                turn.normal_retry = None

    async def _handle_audio_data(
        self, websocket: WebSocket, client_uid: str, data: WSMessage
    ) -> None:
        """Handle incoming audio data"""
        audio_data = data.get("audio", [])
        if self.client_contexts[client_uid].asr_engine is None:
            return
        if not isinstance(audio_data, list) or len(audio_data) > 32000 or len(self.received_data_buffers[client_uid]) + len(audio_data) > 16000 * 60:
            self.received_data_buffers[client_uid] = np.array([])
            await websocket.send_json({"type": "error", "message": "AUDIO_LIMIT"})
            return
        if audio_data:
            self.received_data_buffers[client_uid] = np.append(
                self.received_data_buffers[client_uid],
                np.array(audio_data, dtype=np.float32),
            )

    async def _handle_raw_audio_data(
        self, websocket: WebSocket, client_uid: str, data: WSMessage
    ) -> None:
        """Handle incoming raw audio data for VAD processing"""
        context = self.client_contexts[client_uid]
        chunk = data.get("audio", [])
        if chunk and context.vad_engine is not None:
            for audio_bytes in context.vad_engine.detect_speech(chunk):
                if audio_bytes == b"<|PAUSE|>":
                    await websocket.send_text(
                        json.dumps({"type": "control", "text": "interrupt"})
                    )
                elif audio_bytes == b"<|RESUME|>":
                    pass
                elif len(audio_bytes) > 1024:
                    # Detected audio activity (voice)
                    self.received_data_buffers[client_uid] = np.append(
                        self.received_data_buffers[client_uid],
                        np.frombuffer(audio_bytes, dtype=np.int16).astype(np.float32),
                    )
                    await websocket.send_text(
                        json.dumps({"type": "control", "text": "mic-audio-end"})
                    )

    async def _handle_conversation_trigger(
        self, websocket: WebSocket, client_uid: str, data: WSMessage, *, normal_retry=None
    ) -> None:
        """Handle triggers that start a conversation"""
        if data.get("images") or data.get("type") == "ai-speak-signal":
            await self._reject_generation(websocket, data, "IMAGES_AND_PROACTIVE_DISABLED")
            return
        text = data.get("text", "")
        if not isinstance(text, str) or len(text) > 12000:
            await self._reject_generation(websocket, data, "INPUT_LIMIT")
            return
        if getattr(getattr(self, "client_contexts", {}).get(client_uid), "_ac1_memory_settings_changing", False):
            await self._reject_generation(websocket, data, "SESSION_MEMORY_SETTINGS_BUSY")
            return
        turns = getattr(self, "current_turns", {})
        active = any(task is not None and not task.done() and (uid not in turns or turns[uid].active)
                     for uid, task in self.current_conversation_tasks.items()) or any(turn.active for turn in turns.values())
        if active:
            await self._reject_generation(websocket, data, "GENERATION_BUSY")
            return
        if data.get("type") == "mic-audio-end" and self.client_contexts[client_uid].asr_engine is None:
            await self._reject_generation(websocket, data, "ASR_UNAVAILABLE")
            return
        turn = None
        try:
            from .ac1_session_memory import bind_turn, settings
            is_summary = data.get("type") == "summary-input"
            if is_summary and not settings(self.client_contexts[client_uid])["allow_proposals"]:
                raise GenerationError("SESSION_MEMORY_PROPOSALS_DISABLED")
            if is_summary:
                from .ac1_transcript import selection
                selection(self.client_contexts[client_uid], data.get("selected_message_ids"))
            turn = request_identity(data, getattr(getattr(self, "client_contexts", {}).get(client_uid), "_ac1_session_id", client_uid), summary=is_summary)
            from .ac1_companion_style import normalize_character_model
            turn.desktop_authorized = getattr(websocket, 'scope', {}).get('ac1_desktop_authorized') is True
            turn.character_model = normalize_character_model(
                getattr(self.client_contexts[client_uid], '_ac1_character_model', None)
            )
            bind_turn(self.client_contexts[client_uid], turn)
            seen = self.seen_request_ids.setdefault(client_uid, set())
            if turn.request_id in seen or len(seen) >= 200:
                raise GenerationError("REQUEST_ID_REUSED_OR_LIMIT")
            seen.add(turn.request_id)
            if normal_retry is not None:
                turns[client_uid].normal_retry = None
                turn.retrying_normal = normal_retry
            # Reserve before any await so two WS handlers cannot race the
            # existing one-generation task gate.
            self.current_turns[client_uid] = turn
            turn.sender = websocket.send_text
            await turn.emit({"type": "generation-state", "state": "queued", "elapsed_seconds": 0})
        except GenerationError as error:
            if turn:
                turn.close()
            await self._reject_generation(websocket, data, error.code)
            return
        data = {**data, "_mt1_turn": turn}
        await handle_conversation_trigger(
            msg_type=data.get("type", ""),
            data=data,
            client_uid=client_uid,
            context=self.client_contexts[client_uid],
            websocket=websocket,
            client_contexts=self.client_contexts,
            client_connections=self.client_connections,
            chat_group_manager=self.chat_group_manager,
            received_data_buffers=self.received_data_buffers,
            current_conversation_tasks=self.current_conversation_tasks,
            broadcast_to_group=self.broadcast_to_group,
        )

    async def _handle_normal_retry(self, websocket, client_uid, data):
        from .ac1_session_memory import settings

        if set(data) != {"type", "request_id", "retry_of"}:
            await self._reject_generation(websocket, {"request_id": data.get("request_id")}, "INVALID_NORMAL_RETRY_FIELDS")
            return
        context = self.client_contexts[client_uid]
        previous = self.current_turns.get(client_uid)
        source = previous.normal_retry if previous else None
        if not (getattr(websocket, 'scope', {}).get('ac1_desktop_authorized') is True
                and source is not None and source.prior_messages is not None
                and not previous.active and previous.mode == "deep"
                and previous.state in {"timeout", "budget_exceeded"}
                and data["retry_of"] == previous.request_id
                and previous.session_id == getattr(context, "_ac1_session_id", None)
                and source.history_uid == context.history_uid
                and source.memory_policy_revision == settings(context)["revision"]
                and is_current_history_tail(context.character_config.conf_uid, source.history_uid, source.history_tail)):
            await self._reject_generation(websocket, data, "NORMAL_RETRY_UNAVAILABLE")
            return
        await self._handle_conversation_trigger(websocket, client_uid, {
            "type": "text-input", "mode": "normal", "request_id": data["request_id"], "text": source.text,
        }, normal_retry=source)

    async def _reject_generation(self, websocket, data, code):
        request_id = data.get("request_id")
        valid = isinstance(request_id, str) and re.fullmatch(r"[A-Za-z0-9_-]{8,80}", request_id)
        error = {"type":"error", "message":code}
        if valid:
            error["request_id"] = request_id
        await websocket.send_json(error)
        if valid:
            mode = "summary" if data.get("type") == "summary-input" else data.get("mode", "normal")
            if mode not in {"normal", "deep", "summary"}:
                mode = "normal"
            await websocket.send_json({"type":"generation-state", "request_id":request_id,
                "mode":mode, "final_content_seen":False,
                "state":"budget_exceeded" if "BUDGET" in code else "error", "elapsed_seconds":0,
                "reason_code":code})

    async def _handle_remember_input(self, websocket, client_uid, data):
        from .ac1_generation import feature_status
        from .ac1_transcript import remember
        from .ac1_session_memory import bind_turn, settings
        if not settings(self.client_contexts[client_uid])["allow_proposals"]:
            await self._reject_generation(websocket, data, "SESSION_MEMORY_PROPOSALS_DISABLED")
            return
        if set(data) - {"type", "request_id", "selected_message_id"} or not feature_status()["memory_enabled"]:
            await self._reject_generation(websocket, data, "MT1_MEMORY_DISABLED_OR_INVALID_FIELDS")
            return
        turn = None
        error_code = None
        try:
            turn = request_identity({"type":"text-input", "request_id":data.get("request_id")}, getattr(self.client_contexts[client_uid], "_ac1_session_id", client_uid))
            bind_turn(self.client_contexts[client_uid], turn)
            seen = self.seen_request_ids.setdefault(client_uid, set())
            if turn.request_id in seen or len(seen) >= 200:
                raise GenerationError("REQUEST_ID_REUSED_OR_LIMIT")
            seen.add(turn.request_id)
            turn.sender = websocket.send_text
            await remember(self.client_contexts[client_uid], turn, data.get("selected_message_id"))
        except GenerationError as error:
            error_code = error.code
        finally:
            if turn:
                turn.close()
        if error_code:
            await self._reject_generation(websocket, data, error_code)
        elif turn:
            await turn.stage("completed")

    async def _handle_fetch_configs(
        self, websocket: WebSocket, client_uid: str, data: WSMessage
    ) -> None:
        """Handle fetching available configurations"""
        context = self.client_contexts[client_uid]
        config_files = []
        await websocket.send_text(
            json.dumps({"type": "config-files", "configs": config_files})
        )

    async def _handle_config_switch(
        self, websocket: WebSocket, client_uid: str, data: dict
    ):
        """Handle switching to a different configuration"""
        config_file_name = data.get("file")
        await websocket.send_json({"type": "error", "message": "Fixed local configuration; edit settings and restart"})

    async def _handle_fetch_backgrounds(
        self, websocket: WebSocket, client_uid: str, data: WSMessage
    ) -> None:
        """Handle fetching available background images"""
        bg_files = scan_bg_directory()
        await websocket.send_text(
            json.dumps({"type": "background-files", "files": bg_files})
        )

    async def _handle_audio_play_start(
        self, websocket: WebSocket, client_uid: str, data: WSMessage
    ) -> None:
        """
        Handle audio playback start notification
        """
        group_members = self.chat_group_manager.get_group_members(client_uid)
        if len(group_members) > 1:
            display_text = data.get("display_text")
            if display_text:
                silent_payload = prepare_audio_payload(
                    audio_path=None,
                    display_text=display_text,
                    actions=None,
                    forwarded=True,
                )
                await self.broadcast_to_group(
                    group_members, silent_payload, exclude_uid=client_uid
                )

    async def _handle_group_info(
        self, websocket: WebSocket, client_uid: str, data: WSMessage
    ) -> None:
        """Handle group info request"""
        await self.send_group_update(websocket, client_uid)

    async def _handle_init_config_request(
        self, websocket: WebSocket, client_uid: str, data: WSMessage
    ) -> None:
        """Handle request for initialization configuration"""
        context = self.client_contexts.get(client_uid)
        if not context:
            context = self.default_context_cache

        await websocket.send_text(
            json.dumps(
                {
                    "type": "set-model-and-conf",
                    "model_info": context.live2d_model.model_info,
                    "conf_name": context.character_config.conf_name,
                    "conf_uid": context.character_config.conf_uid,
                    "client_uid": client_uid,
                }
            )
        )

    async def _handle_heartbeat(
        self, websocket: WebSocket, client_uid: str, data: WSMessage
    ) -> None:
        """Handle heartbeat messages from clients"""
        try:
            await websocket.send_json({"type": "heartbeat-ack"})
        except Exception as e:
            logger.error(f"Error sending heartbeat acknowledgment: {e}")
