"""Versioned metadata/retrieval layered on the existing Core entities store."""
from __future__ import annotations

from contextlib import contextmanager
from copy import deepcopy
from datetime import datetime, timezone
import hashlib
import json
import math
import os
from pathlib import Path
import re
import sqlite3
import unicodedata
import uuid

from .security import CoreError, canonical_hash, safe_fd


def text_hash(value):
    return hashlib.sha256(value.encode('utf-8')).hexdigest()


def normalized(value):
    return unicodedata.normalize('NFKC', value).casefold().strip()


CONCEPTS = {
    'go': ('golang', 'goroutine', 'channel', '协程', '通道', 'go'),
    'java': ('java', 'jvm', 'spring', 'redisson'),
    '408': ('408', '考研', '计算机网络', '操作系统', '数据结构', '计组', '复习进度'),
    'style': ('先举例', '先例子', '例子优先', '先例后理', '先示例', '先演示', '再原理', '先看例子', '平时习惯', '我的习惯', '按我习惯', '讲解方式', '学习方式', '学习风格'),
    'example': ('举例', '例子', '示例', '解释', '讲解', '原理'),
    'lock': ('互斥', '加锁', '锁', 'mutex', 'trylock'),
    'life': ('生活', '散步', '喝水', '作息', '运动', '休息偏好'),
}


def features(value):
    value = normalized(value)
    identifiers = set(re.findall(r'[a-z_][a-z0-9_]*|\d+', value))
    cjk = re.findall(r'[\u3400-\u9fff]+', value)
    bigrams = {part[i:i + 2] for part in cjk for i in range(max(0, len(part) - 1))}
    concepts = {key for key, words in CONCEPTS.items() if any(
        (word in identifiers if re.fullmatch(r'[a-z0-9_]+', word) else word in value) for word in words)}
    return identifiers, bigrams, concepts


def estimated_tokens(value):
    # Deliberately labeled an estimate; the backend separately budgets the full
    # Gemma payload and checks observed prompt_eval_count, not a fake tokenizer.
    cjk = sum('\u3400' <= char <= '\u9fff' for char in value)
    remaining = ''.join(char for char in value if not '\u3400' <= char <= '\u9fff')
    return cjk + math.ceil(len(remaining) / 3) + 8


def safe_content(content):
    if not isinstance(content, str) or not content.strip() or len(content) > 4000:
        raise CoreError('INVALID_PARAMS')
    if re.search(r'(?i)</?think(?:>|\s)|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:sk-[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9_]{15,}|github_pat_[A-Za-z0-9_]{15,})\b', content):
        raise CoreError('SENSITIVE_MEMORY_REJECTED')
    if re.search(r'(?i)(?:password|passwd|api[ _-]?key|authorization|cookie|token|密码|口令|验证码|密钥)\s*(?:[:：=]|是|为)\s*\S{2,}', content):
        raise CoreError('SENSITIVE_MEMORY_REJECTED')
    if re.search(r'(?i)\b(?:otp|api[ _-]?key|cookie|password)\s+[A-Za-z0-9_.+/=-]{4,}|(?:验证码|密码|密钥|口令)\s*[0-9A-Za-z_.+/=-]{4,}', content):
        raise CoreError('SENSITIVE_MEMORY_REJECTED')
    if re.search(r'(?:以后|今后).{0,10}(?:无需|不用|不必).{0,6}(?:审批|授权|确认)|(?:目录|项目).{0,8}(?:已授权|永久授权)', content):
        raise CoreError('PERMISSION_IS_NOT_MEMORY')
    return content.strip()


class MemoryStore:
    def __init__(self, core, *, migrate=True):
        self.core, self.db = core, core.db
        self.tickets = {}
        self.scope_states = {}
        self.last_feature = self.feature_enabled()
        self.migration_backup = None
        if migrate and not self.db.execute('SELECT 1 FROM schema_migrations WHERE version=2').fetchone():
            self.migrate()

    def feature_enabled(self):
        return self.core.mt1_memory_feature()

    def stamp(self):
        return datetime.fromtimestamp(self.core.clock(), timezone.utc).isoformat()

    @contextmanager
    def transaction(self):
        own = not self.db.in_transaction
        if own: self.db.execute('BEGIN IMMEDIATE')
        try:
            yield
            if own: self.db.execute('COMMIT')
        except Exception:
            if own and self.db.in_transaction: self.db.execute('ROLLBACK')
            raise

    def migrate(self):
        backup = self.core.data_dir / ('core.pre-mt1-v1-' + uuid.uuid4().hex + '.sqlite3')
        fd = os.open(backup, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        os.close(fd)
        destination = sqlite3.connect(backup)
        try:
            self.db.backup(destination)
        finally:
            destination.close()
        backup.chmod(0o600)
        self.migration_backup = backup
        try:
            with self.transaction():
                self.db.execute('CREATE TABLE IF NOT EXISTS memory_tombstones(id TEXT NOT NULL,version INTEGER NOT NULL,removed_at TEXT NOT NULL,PRIMARY KEY(id,version))')
                self.db.execute("INSERT OR IGNORE INTO kv VALUES('memory_revision','0')")
                for kind in ('memories', 'memory_proposals'):
                    for row in self.core.all(kind):
                        converted = self.migrate_row(row, kind)
                        if converted is None:
                            self.remove(kind, row)
                        else:
                            self.core.put(kind, converted)
                self.db.execute('INSERT INTO schema_migrations VALUES(2,?)', (self.stamp(),))
        except Exception:
            raise CoreError('MEMORY_MIGRATION_FAILED') from None

    def migrate_row(self, row, kind):
        row = deepcopy(row)
        row.update(version=1, memory_schema=2, allow_cloud=False,
            scope={'kind': 'personal'}, topic_tags=[], dependency_ids=[], expires_at=None,
            source_kind='legacy_confirmed' if kind == 'memories' else 'legacy_proposal',
            source_ref={'kind': 'legacy_core_record', 'id': row['id']})
        row['status'] = 'accepted' if kind == 'memories' else 'pending'
        row['source_status'] = ('user_reviewed_summary_not_verified_fact' if row.get('type') == 'summary' else 'explicit_user_accepted_preference')
        if kind == 'memories':
            # V1 formal rows could only be created by UI acceptance. Preserve
            # the actual consent_at where present, never manufacture model consent.
            row['accepted_at'] = row.get('consent_at') or row.get('created_at')
        else:
            row['preview_expires_at'] = datetime.fromtimestamp(self.core.clock() + 300, timezone.utc).isoformat()
        try: safe_content(row['content'])
        except CoreError:
            if kind == 'memory_proposals': return None
            row['status'] = 'blocked_sensitive'  # Keep existing user data inspectable, never recall it.
        if kind == 'memory_proposals': row['content_hash'] = self.preview_hash(row)
        return row

    def revision(self):
        return int(json.loads(self.db.execute("SELECT value FROM kv WHERE key='memory_revision'").fetchone()[0]))

    def bump(self):
        value = self.revision() + 1
        self.db.execute("UPDATE kv SET value=? WHERE key='memory_revision'", (json.dumps(value),))
        # Tickets/candidates generated from an old runtime context cannot land
        # after revocation. Manual explicit previews remain user-controlled.
        self.tickets.clear()
        for row in self.core.all('memory_proposals'):
            if row.get('source_kind') in ('chat_summary', 'user_message', 'model_proposal'):
                self.remove('memory_proposals', row)
        return value

    def remove(self, kind, row):
        self.db.execute('DELETE FROM entities WHERE kind=? AND id=?', (kind, row['id']))
        self.db.execute('INSERT OR IGNORE INTO memory_tombstones VALUES(?,?,?)', (row['id'], row.get('version', 1), self.stamp()))

    def scope(self, value):
        value = value or {'kind': 'personal'}
        kind, key = value.get('kind'), value.get('id')
        if kind not in ('personal', 'topic', 'project') or (kind == 'personal' and key) or (kind != 'personal' and not key):
            raise CoreError('INVALID_SCOPE')
        if kind == 'project' and not self.project_allowed(key): raise CoreError('SCOPE_UNAUTHORIZED')
        return {'kind': kind, **({'id': key} if key else {})}

    def project_allowed(self, key):
        try:
            root = self.core.get('projects', key)
            with safe_fd(root, '', directory=True): return True
        except CoreError: return False

    def normalize_expiry(self, value):
        if value is None: return None
        try:
            dt = datetime.fromisoformat(value.replace('Z', '+00:00'))
            if dt.tzinfo is None or dt.timestamp() <= self.core.clock(): raise ValueError
            return dt.astimezone(timezone.utc).isoformat()
        except (ValueError, TypeError): raise CoreError('INVALID_PARAMS') from None

    def expired(self, value):
        return bool(value and datetime.fromisoformat(value).timestamp() <= self.core.clock())

    def require_enabled(self):
        if not self.feature_enabled(): raise CoreError('MEMORY_FEATURE_DISABLED')
        if not self.core.setting('enable_memory'): raise CoreError('MEMORY_DISABLED')

    def current(self, memory_id):
        row = self.core.get('memories', memory_id)
        if row.get('status') != 'accepted' or self.expired(row.get('expires_at')):
            raise CoreError('MEMORY_UNAVAILABLE')
        return row

    def dependencies(self, values, scope):
        output = []
        for dependency in values or []:
            row = self.current(dependency['id'])
            if row['version'] != dependency['version']: raise CoreError('STALE_DEPENDENCY')
            dep_scope = row['scope']
            if dep_scope['kind'] != 'personal' and scope != dep_scope:
                raise CoreError('SCOPE_UNAUTHORIZED')
            if dep_scope['kind'] == 'project' and not self.project_allowed(dep_scope['id']):
                raise CoreError('SCOPE_UNAUTHORIZED')
            output.append({'id': row['id'], 'version': row['version']})
        return output

    def invalidate_dependents(self, memory_id):
        invalidated, queue = [], [memory_id]
        while queue:
            changed = queue.pop()
            for kind in ('memories', 'memory_proposals'):
                for row in self.core.all(kind):
                    if any(dep['id'] == changed for dep in row.get('dependency_ids', [])):
                        self.remove(kind, row)
                        if row['id'] not in invalidated:
                            invalidated.append(row['id']); queue.append(row['id'])
        return invalidated

    def maintenance(self):
        with self.transaction():
            changed = self.feature_enabled() != self.last_feature
            self.last_feature = self.feature_enabled()
            for row in self.core.all('memory_proposals'):
                if self.expired(row.get('preview_expires_at')): self.remove('memory_proposals', row)
            for row in self.core.all('memories'):
                if self.expired(row.get('expires_at')):
                    self.remove('memories', row); self.invalidate_dependents(row['id']); changed = True
                elif row.get('scope', {}).get('kind') == 'project':
                    key = row['scope']['id']; allowed = self.project_allowed(key)
                    if key in self.scope_states and self.scope_states[key] != allowed: changed = True
                    self.scope_states[key] = allowed
            for ticket_id, ticket in list(self.tickets.items()):
                if ticket['expires_epoch'] <= self.core.clock(): self.tickets.pop(ticket_id, None)
            if changed: self.bump()

    def status(self):
        self.maintenance()
        return {'memory_revision': self.revision(), 'enabled': self.feature_enabled() and self.core.setting('enable_memory'),
                'feature_enabled': self.feature_enabled()}

    def preview_hash(self, row):
        return canonical_hash({key: row.get(key) for key in ('version', 'type', 'content', 'scope', 'topic_tags', 'expires_at', 'dependency_ids', 'replacement_for', 'replacement_version')})

    def conflicts(self, row):
        tokens = features(row['content'] + ' ' + ' '.join(row.get('topic_tags', [])))[2]
        return [{'id': old['id'], 'version': old['version'], 'content': old['content']}
            for old in self.core.all('memories') if old.get('status') == 'accepted'
            and old.get('scope') == row['scope'] and old.get('type') == row['type']
            and (old['id'] == row.get('replacement_for') or bool(tokens & features(old['content'] + ' ' + ' '.join(old.get('topic_tags', [])))[2]))][:5]

    def propose(self, params, actor='ui', source=None):
        self.require_enabled()
        content = safe_content(params['content'])
        self.safe_tags(params.get('topic_tags', []))
        scope = self.scope(params.get('scope')) if actor != 'tool' else {'kind': 'personal'}
        if actor == 'tool':
            source = {'source_kind': 'model_proposal', 'source_ref': {'kind': 'untrusted_model_proposal'},
                      'source_status': 'model_proposal_unverified'}
        elif source is None:
            source = {'source_kind': 'manual', 'source_ref': {'kind': 'trusted_ui_manual', 'id': uuid.uuid4().hex},
                      'source_status': 'user_reviewed_summary_not_verified_fact' if params['type'] == 'summary' else 'explicit_user_preference_candidate'}
        obj = {'id': uuid.uuid4().hex, 'type': params['type'], 'content': content, 'version': 1,
            'status': 'pending', 'scope': scope, 'topic_tags': list(dict.fromkeys(params.get('topic_tags', []))),
            'expires_at': self.normalize_expiry(params.get('expires_at')), 'dependency_ids': params.get('dependency_ids', []),
            'created_at': self.stamp(), 'updated_at': self.stamp(), 'allow_cloud': False, 'memory_schema': 2,
            'preview_expires_at': datetime.fromtimestamp(self.core.clock() + 300, timezone.utc).isoformat(), **source}
        target = params.get('replacement_for')
        if target:
            current = self.current(target)
            obj.update(replacement_for=target, replacement_version=current['version'])
        obj['content_hash'] = self.preview_hash(obj)
        self.core.put('memory_proposals', obj)
        output = self.public(obj, proposal=True)
        if actor == 'tool': output.pop('conflicts', None)
        return output

    def public(self, row, proposal=False):
        result = {key: value for key, value in row.items() if not key.startswith('_')}
        if proposal:
            result['proposal_id'] = result['id']; result['conflicts'] = self.conflicts(row)
        return result

    def proposal(self, params):
        try: row = self.core.get('memory_proposals', params['proposal_id'])
        except CoreError: raise CoreError('STALE_PROPOSAL') from None
        if params.get('expected_version') != row['version']: raise CoreError('VERSION_CONFLICT')
        if params.get('content_hash') != row['content_hash']: raise CoreError('PREVIEW_CHANGED')
        if self.expired(row['preview_expires_at']): raise CoreError('EXPIRED')
        return row

    def proposal_update(self, params):
        self.require_enabled(); row = self.proposal(params)
        if 'content' in params:
            content = safe_content(params['content'])
            if content != row['content'] and row['source_kind'] == 'user_message':
                row['source_status'] = 'selected_user_statement_user_edited'
            row['content'] = content
        if 'scope' in params:
            scope = self.scope(params['scope'])
            if row.get('_ticket_id') and scope != row['scope']: raise CoreError('SOURCE_SCOPE_BOUND')
            row['scope'] = scope
        if 'topic_tags' in params:
            self.safe_tags(params['topic_tags'])
            row['topic_tags'] = list(dict.fromkeys(params['topic_tags']))
        if 'expires_at' in params: row['expires_at'] = self.normalize_expiry(params['expires_at'])
        row.update(version=row['version'] + 1, updated_at=self.stamp())
        row['content_hash'] = self.preview_hash(row)
        self.core.put('memory_proposals', row)
        return self.public(row, proposal=True)

    def accept(self, params):
        self.require_enabled(); proposal = self.proposal(params)
        safe_content(proposal['content']); self.scope(proposal['scope'])
        self.dependencies(proposal.get('dependency_ids', []), proposal['scope'])
        invalidated = []
        if proposal.get('replacement_for'):
            old = self.current(proposal['replacement_for'])
            if old['version'] != proposal['replacement_version']: raise CoreError('VERSION_CONFLICT')
            invalidated = self.invalidate_dependents(old['id']); self.remove('memories', old)
        obj = {key: value for key, value in proposal.items() if key not in ('content_hash', 'preview_expires_at', 'replacement_version', '_ticket_id')}
        obj.update(id=uuid.uuid4().hex, status='accepted', accepted_at=self.stamp(), consent_at=self.stamp(), updated_at=self.stamp())
        self.core.put('memories', obj)
        self.remove('memory_proposals', proposal)
        self.bump()
        return self.public(obj) | {'memory_revision': self.revision(), 'invalidated_ids': invalidated}

    def update(self, params):
        row = self.current(params['memory_id'])
        if params.get('expected_version') != row['version']: raise CoreError('VERSION_CONFLICT')
        content = safe_content(params['content'])
        scope = self.scope(params.get('scope', row['scope']))
        invalidated = self.invalidate_dependents(row['id'])
        self.db.execute('INSERT OR IGNORE INTO memory_tombstones VALUES(?,?,?)', (row['id'], row['version'], self.stamp()))
        row.update(content=content, scope=scope, version=row['version'] + 1, updated_at=self.stamp(), consent_at=self.stamp())
        if 'topic_tags' in params:
            self.safe_tags(params['topic_tags'])
            row['topic_tags'] = list(dict.fromkeys(params['topic_tags']))
        if 'expires_at' in params: row['expires_at'] = self.normalize_expiry(params['expires_at'])
        self.core.put('memories', row); self.bump()
        return self.public(row) | {'memory_revision': self.revision(), 'invalidated_ids': invalidated}

    def delete(self, params):
        row = self.core.get('memories', params['memory_id'])
        if params.get('expected_version') != row['version']: raise CoreError('VERSION_CONFLICT')
        invalidated = self.invalidate_dependents(row['id']); self.remove('memories', row); self.bump()
        return {'id': row['id'], 'deleted': True, 'memory_revision': self.revision(), 'invalidated_ids': invalidated}

    def reject(self, params):
        row = self.core.get('memory_proposals', params['proposal_id'])
        if params.get('expected_version') is not None and params['expected_version'] != row['version']:
            raise CoreError('VERSION_CONFLICT')
        if params.get('content_hash') is not None and params['content_hash'] != row['content_hash']:
            raise CoreError('PREVIEW_CHANGED')
        self.remove('memory_proposals', row)
        return {'id': row['id'], 'status': 'rejected', 'memory_revision': self.revision()}

    def source(self, params):
        self.require_enabled()
        self.safe_tags(params.get('topic_tags', []))
        if len(self.tickets) >= 200: raise CoreError('LIMIT_EXCEEDED')
        refs = params['message_refs']
        if len({ref['id'] for ref in refs}) != len(refs): raise CoreError('SOURCE_UNTRUSTED')
        if params['source_kind'] == 'user_message' and (len(refs) != 1 or not params.get('content_hash') or any(ref['kind'] != 'user_statement' for ref in refs)):
            raise CoreError('SOURCE_UNTRUSTED')
        for ref in refs:
            if ref['kind'] == 'verified_tool_result':
                row = self.db.execute("SELECT status FROM approvals WHERE id=?", (ref.get('receipt_id'),)).fetchone()
                if row is None or row['status'] != 'executed': raise CoreError('SOURCE_UNTRUSTED')
        scope = self.scope(params.get('scope'))
        dependencies = self.dependencies(params.get('dependency_ids', []), scope)
        key = uuid.uuid4().hex
        self.tickets[key] = {**deepcopy(params), 'scope': scope, 'dependency_ids': dependencies,
            'revision': self.revision(), 'expires_epoch': self.core.clock() + 300, 'proposal_id': None}
        return {'ticket_id': key, 'memory_revision': self.revision(), 'expires_at': datetime.fromtimestamp(self.core.clock() + 300, timezone.utc).isoformat()}

    @staticmethod
    def safe_tags(tags):
        # Tags enter both UI exports and the retrieval query. They are subject
        # to the same explicit-secret exclusion as the candidate body.
        for tag in tags: safe_content(tag)

    def draft(self, params):
        self.require_enabled()
        ticket = self.tickets.get(params['ticket_id'])
        if not ticket or ticket['expires_epoch'] <= self.core.clock() or ticket['revision'] != self.revision():
            raise CoreError('STALE_SOURCE')
        if ticket['proposal_id']: raise CoreError('SOURCE_ALREADY_USED')
        if ticket['source_kind'] == 'user_message' and text_hash(params['content']) != ticket['content_hash']:
            raise CoreError('SOURCE_CONTENT_CHANGED')
        source = {'source_kind': ticket['source_kind'], 'source_status': 'user_reviewed_summary_not_verified_fact' if ticket['source_kind'] == 'chat_summary' else 'selected_user_statement_candidate',
            'source_ref': {'kind': ticket['source_kind'], 'session_id': ticket['session_id'], 'request_id': ticket['request_id'],
                           'message_refs': ticket['message_refs'], 'selection_hash': ticket['selection_hash']}, '_ticket_id': params['ticket_id']}
        row = self.propose({'type': 'summary' if ticket['source_kind'] == 'chat_summary' else 'preference',
            'content': params['content'], 'scope': ticket['scope'], 'topic_tags': ticket.get('topic_tags', []),
            'dependency_ids': ticket['dependency_ids']}, actor='backend', source=source)
        ticket['proposal_id'] = row['id']
        return row

    def cancel_source(self, params):
        ticket = self.tickets.pop(params['ticket_id'], None)
        removed = False
        if ticket and ticket.get('proposal_id'):
            try:
                row = self.core.get('memory_proposals', ticket['proposal_id'])
                self.remove('memory_proposals', row); removed = True
            except CoreError: pass  # An independently UI-accepted formal record is never deleted.
        return {'cancelled': True, 'pending_proposal_removed': removed}

    def bundle(self, params):
        status = self.status()
        budget = params['budget_tokens']
        result = {**status, 'items': [], 'budget': {'limit': budget, 'estimated_tokens': 0, 'estimated': True}}
        if not status['enabled'] or budget == 0: return result
        maximum = 512 if self.core.mt1_flags().get('deep_8k_qualified') else 384
        if budget > maximum: raise CoreError('INVALID_PARAMS')
        if any(not self.project_allowed(key) for key in params.get('project_ids', [])): raise CoreError('SCOPE_UNAUTHORIZED')
        query = normalized(params['query'] + ' ' + ' '.join(params.get('topic_tags', [])))
        q_words, q_bigrams, q_concepts = features(query)
        ranked = []
        for row in self.core.all('memories'):
            if row.get('status') != 'accepted' or self.expired(row.get('expires_at')): continue
            scope = row['scope']
            if scope['kind'] == 'project' and (scope['id'] not in params.get('project_ids', []) or not self.project_allowed(scope['id'])): continue
            if scope['kind'] == 'topic' and not (scope['id'] == params['session_id'] or normalized(scope['id']) in query): continue
            try: self.dependencies(row.get('dependency_ids', []), scope)
            except CoreError: continue
            words, bigrams, concepts = features(row['content'] + ' ' + ' '.join(row.get('topic_tags', [])))
            if ('java' in q_concepts and 'go' in concepts and 'java' not in concepts) or ('go' in q_concepts and 'java' in concepts and 'go' not in concepts): continue
            common_words, common_bigrams, common_concepts = q_words & words, q_bigrams & bigrams, q_concepts & concepts
            short_match = len(normalized(params['query'])) <= 3 and normalized(params['query']) and normalized(params['query']) in normalized(row['content'])
            style = row['type'] == 'preference' and 'style' in concepts and bool(q_concepts & {'style', 'example', 'go', 'java', '408'})
            score = 2 * len(common_words) + .5 * len(common_bigrams) + 3 * len(common_concepts) + (2 if short_match else 0) + (2 if style else 0)
            if score < 2 or not (common_words or len(common_bigrams) >= 2 or common_concepts or short_match or style): continue
            ranked.append((score, row.get('updated_at', ''), style, row))
        ranked.sort(key=lambda item: (item[0], item[1]), reverse=True)
        used, generic, related = 0, 0, 0
        for score, _, style, row in ranked:
            if len(result['items']) >= 5: break
            if style and generic: continue
            if not style and related >= 4: continue
            short = row['content'][:160]
            item = {'id': row['id'], 'version': row['version'], 'type': row['type'],
                'short_content': short, 'source_kind': row['source_kind'], 'source_status': row.get('source_status'),
                'scope': row['scope'], 'reason': 'confirmed_learning_style' if style else 'query_topic_overlap',
                'truncated': len(row['content']) > len(short)}
            cost = estimated_tokens(json.dumps(item, ensure_ascii=False, separators=(',', ':')))
            if used + cost > budget: continue
            result['items'].append(item)
            used += cost; generic += int(style); related += int(not style)
        result['budget']['estimated_tokens'] = used
        return result
