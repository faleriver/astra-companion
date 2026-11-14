import unittest
from coordinate_contract import assert_canvas, convert_point, crop_size, transform_joint

class Contracts(unittest.TestCase):
    def test_same_numbers_do_not_mean_same_crop(self):
        rect=[0,21,903,1379]
        self.assertEqual(crop_size(rect,convention='xywh'),(903,1379))
        self.assertEqual(crop_size(rect,convention='xyxy'),(903,1358))

    def test_ambiguous_crop_rejected(self):
        with self.assertRaises(ValueError): crop_size([0,21,903,1379],convention=None)

    def test_c00_cannot_be_mislabeled_runtime(self):
        with self.assertRaises(ValueError): assert_canvas('runtime-crop',(903,1358))

    def test_same_top_origin_no_vertical_rescale(self):
        self.assertEqual(convert_point((650,580),'c00-crop','runtime-crop'),(650,580))

    def test_right_wrist_round_trip(self):
        source=(650,601)
        self.assertEqual(convert_point(source,'figure2-source','runtime-crop'),(650,580))
        q1=convert_point(source,'figure2-source','q1-legs-canvas')
        self.assertEqual(q1,(797,781))
        self.assertEqual(convert_point(q1,'q1-legs-canvas','figure2-source'),source)

    def test_arm_work_matches_delivered_contract(self):
        arm=convert_point((650,601),'figure2-source','arm-work')
        self.assertAlmostEqual(arm[0],1063)
        self.assertAlmostEqual(arm[1],921.5)
        q1=convert_point(arm,'arm-work','q1-legs-canvas')
        self.assertAlmostEqual(q1[0],797)
        self.assertAlmostEqual(q1[1],781)

    def test_bottom_strip_must_not_be_invented(self):
        with self.assertRaisesRegex(ValueError,'NO_SOURCE_PIXELS'):
            convert_point((450,1370),'runtime-crop','c00-crop')

    def test_unknown_joint_stays_unknown(self):
        self.assertIsNone(convert_point(None,'figure2-source','runtime-crop'))
        r=transform_joint({'xy_px':(650,601),'kind':'visible_seam_proxy'},'figure2-source','runtime-crop')
        self.assertIsNone(r['true_anatomical_bone_center'])
        self.assertEqual(r['kind'],'visible_seam_proxy')

    def test_nonfinite_rejected(self):
        with self.assertRaises(ValueError): convert_point((float('nan'),30),'figure2-source','runtime-crop')

if __name__ == '__main__': unittest.main()
