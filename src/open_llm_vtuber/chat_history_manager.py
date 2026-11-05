"""AC1 bounded, process-memory chat history. No transcript files are written.

Long-term memories live in Astra Core and require separate explicit consent.
The upstream JSON persistence implementation remains recoverable at v1.2.1.
"""
from copy import deepcopy
from datetime import datetime
from uuid import uuid4

_histories = {}


def create_new_history(conf_uid):
    if len(_histories) >= 20:
        _histories.pop(next(iter(_histories)))
    uid = uuid4().hex
    _histories[(conf_uid, uid)] = [{"role": "metadata", "timestamp": datetime.now().astimezone().isoformat()}]
    return uid


def store_message(conf_uid, history_uid, role, content, name=None, avatar=None, *, replay=True):
    history = _histories.get((conf_uid, history_uid))
    if history is None:
        return
    message = {"role": role, "content": str(content)[:12000], "timestamp": datetime.now().astimezone().isoformat()}
    if name: message["name"] = name
    if avatar: message["avatar"] = avatar
    if not replay: message['replay'] = False
    history.append(message)
    if len(history) > 101:
        del history[1:len(history) - 100]
    return message


def is_current_history_tail(conf_uid, history_uid, message):
    history = _histories.get((conf_uid, history_uid))
    return bool(history and history[-1] is message)


def get_metadata(conf_uid, history_uid):
    history = _histories.get((conf_uid, history_uid), [])
    return deepcopy(history[0]) if history else {}


def update_metadate(conf_uid, history_uid, metadata):
    history = _histories.get((conf_uid, history_uid))
    if not history: return False
    history[0].update(metadata)
    return True


def get_history(conf_uid, history_uid):
    return deepcopy([m for m in _histories.get((conf_uid, history_uid), []) if m["role"] != "metadata"])


def get_history_list(conf_uid):
    return [{"uid": uid, "latest_message": deepcopy(messages[-1]), "timestamp": messages[-1]["timestamp"]}
            for (conf, uid), messages in reversed(list(_histories.items())) if conf == conf_uid and len(messages) > 1]


def delete_history(conf_uid, history_uid):
    return _histories.pop((conf_uid, history_uid), None) is not None


def modify_latest_message(conf_uid, history_uid, role, new_content):
    history = _histories.get((conf_uid, history_uid))
    if not history or history[-1]["role"] != role: return False
    history[-1]["content"] = str(new_content)[:12000]
    return True


def rename_history_file(conf_uid, old_history_uid, new_history_uid):
    # IDs are opaque capabilities; changing a display title never changes an ID.
    return False
