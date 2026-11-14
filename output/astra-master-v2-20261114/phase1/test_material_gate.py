import copy
import unittest
from material_gate import composition_gate, replacement_gate


class StaticMaterialGateTests(unittest.TestCase):
    def setUp(self):
        self.part={'id':'astra.upperbody:B10/reused/hand','view_id':'astra.upperbody:B10/reused',
                   'canvas_px':[1200,1800],'owner':'hand_skin','owner_evidence':{'sha256':'metadata-sha'},
                   'source':{'sha256':'pixel-sha'},'visible':True,'hash_verified':True,
                   'local_to_view':[1,0,0,1,0,0]}
        self.view={'id':self.part['view_id'],'canvas_px':[1200,1800],
                   'reconstruction':{'pass':True},'asset_hashes_verified':True,'parts':[copy.deepcopy(self.part)]}
    def test_exact_same_view_static_allowed(self):
        r=composition_gate(self.view,[self.part]);self.assertTrue(r['allowed']);self.assertFalse(r['runtime_approved'])
    def test_static_success_does_not_allow_motion(self):
        self.assertFalse(composition_gate(self.view,[self.part],'animation')['allowed'])
    def test_same_size_different_pose_rejected(self):
        self.part['view_id']='astra.upperbody:B11/reused'
        self.assertIn(self.part['id']+':cross_pose_or_view_mix',composition_gate(self.view,[self.part])['reasons'])
    def test_missing_component_rejected(self):
        self.assertFalse(composition_gate(self.view,[])['allowed'])
    def test_duplicated_component_rejected(self):
        self.assertFalse(composition_gate(self.view,[self.part,self.part])['allowed'])
    def test_hidden_reference_rejected(self):
        self.part['visible']=False;self.assertFalse(composition_gate(self.view,[self.part])['allowed'])
    def test_unknown_owner_rejected(self):
        self.part['owner']=None;self.assertFalse(composition_gate(self.view,[self.part])['allowed'])
    def test_same_pixels_cannot_claim_another_material_owner(self):
        self.part['owner']='wing_membrane'
        result=composition_gate(self.view,[self.part])
        self.assertFalse(result['allowed'])
        self.assertIn(self.part['id']+':frozen_material_ownership_changed',result['reasons'])
    def test_matching_owner_name_cannot_substitute_its_evidence(self):
        self.part['owner_evidence']={'sha256':'other-pose-metadata'}
        self.assertFalse(composition_gate(self.view,[self.part])['allowed'])
    def test_canvas_mismatch_rejected(self):
        self.part['canvas_px']=[1024,1536];self.assertFalse(composition_gate(self.view,[self.part])['allowed'])
    def test_hash_replacement_rejected(self):
        self.part['source']['sha256']='different-source';self.assertFalse(composition_gate(self.view,[self.part])['allowed'])
    def test_mirroring_rejected(self):
        self.part['local_to_view']=[-1,0,0,1,0,0];self.assertFalse(composition_gate(self.view,[self.part])['allowed'])
    def test_unmeasured_transform_rejected(self):
        self.part['local_to_view']=None;self.assertFalse(composition_gate(self.view,[self.part])['allowed'])
    def test_finite_but_changed_transform_rejected(self):
        self.part['local_to_view']=[1,0,0,1,0,21];self.assertFalse(composition_gate(self.view,[self.part])['allowed'])
    def test_nan_rejected(self):
        self.part['local_to_view']=[float('nan'),0,0,1,0,0];self.assertFalse(composition_gate(self.view,[self.part])['allowed'])
    def test_boolean_is_not_a_measured_affine_coordinate(self):
        self.part['local_to_view']=[True,0,0,1,0,0]
        self.assertIn(self.part['id']+':nonfinite_affine',composition_gate(self.view,[self.part])['reasons'])
    def test_failed_raster_reconstruction_rejected(self):
        self.view['reconstruction']['pass']=False;self.assertFalse(composition_gate(self.view,[self.part])['allowed'])
    def test_successful_numeric_trial_still_visually_rejected(self):
        r=replacement_gate({'numeric_pass':True,'visual_status':'FAIL_LOCAL_EDGE_AND_SKIN_MATCH_NOT_APPROVED'})
        self.assertFalse(r['allowed']);self.assertIn('historical_visual_rejection',r['reasons'])


if __name__=='__main__':unittest.main()
