"""Conservative composition contracts; a static reconstruction is not a rig."""
import math


def affine_error(matrix):
    if not isinstance(matrix, list) or len(matrix) != 6:
        return 'missing_affine'
    if any(isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) for v in matrix):
        return 'nonfinite_affine'
    a, b, c, d, _, _ = matrix
    if a*d-b*c <= 0:
        return 'mirrored_or_singular_affine'
    return None


def composition_gate(view, components, requested_mode='same_pose_static'):
    errors = []
    if requested_mode != 'same_pose_static':
        errors.append('continuous_rig_not_verified')
    if not components:
        errors.append('no_material_components')
    if view.get('reconstruction', {}).get('pass') is not True:
        errors.append('reconstruction_not_verified')
    if view.get('asset_hashes_verified') is not True:
        errors.append('source_hash_not_verified')
    expected = [p for p in view.get('parts', []) if p.get('visible') is True]
    if [p.get('id') for p in components] != [p.get('id') for p in expected]:
        errors.append('ordered_reconstruction_set_changed')
    baseline = {p.get('id'): p for p in expected}
    for part in components:
        tag = part.get('id', '?')
        if part.get('view_id') != view.get('id'):
            errors.append(tag + ':cross_pose_or_view_mix')
        if part.get('canvas_px') != view.get('canvas_px'):
            errors.append(tag + ':coordinate_canvas_mismatch')
        if not part.get('owner') or not part.get('owner_evidence'):
            errors.append(tag + ':unproven_material_owner')
        if not part.get('source', {}).get('sha256') or not part.get('hash_verified'):
            errors.append(tag + ':unverified_source')
        if part.get('visible') is not True:
            errors.append(tag + ':hidden_reference_not_default')
        reason = affine_error(part.get('local_to_view'))
        if reason:
            errors.append(tag + ':' + reason)
        original = baseline.get(tag)
        if original and (part.get('source') != original.get('source') or
                         part.get('local_to_view') != original.get('local_to_view')):
            errors.append(tag + ':frozen_reconstruction_changed')
        if original and (part.get('owner') != original.get('owner') or
                         part.get('owner_evidence') != original.get('owner_evidence')):
            errors.append(tag + ':frozen_material_ownership_changed')
    return {'allowed': not errors, 'mode': requested_mode, 'reasons': errors,
            'runtime_approved': False,
            'scope': 'Only exact, ordered reconstruction of this same frozen static view. No body-part swapping, animation or garment readiness.'}


def replacement_gate(trial):
    """A numeric success never overturns a recorded visual rejection."""
    reasons = []
    state = str(trial.get('visual_status', trial.get('status', ''))).lower()
    if any(w in state for w in ('fail', 'reject', 'not_approved')):
        reasons.append('historical_visual_rejection')
    if trial.get('source_verified') is not True:
        reasons.append('source_unverified')
    if trial.get('registration_verified') is not True:
        reasons.append('registration_unverified')
    if trial.get('ownership_verified') is not True:
        reasons.append('ownership_unverified')
    if trial.get('visual_approved') is not True:
        reasons.append('visual_approval_missing')
    if trial.get('runtime_verified') is not True:
        reasons.append('runtime_not_verified')
    return {'allowed': not reasons, 'reasons': reasons}
