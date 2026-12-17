import unittest

from app.tracking import ObjectTracker


class ObjectTrackerTests(unittest.TestCase):
    def test_matches_by_overlap_and_class_when_detection_order_changes(self):
        tracker = ObjectTracker()
        left = (1, [0, 0, 20, 20])
        right = (1, [40, 0, 60, 20])
        left_id, right_id = tracker.update([left, right], 1)
        self.assertNotEqual(left_id, right_id)

        moved_left = (1, [2, 0, 22, 20])
        other_class = (2, left[1])
        next_ids = tracker.update([right, moved_left, other_class], 2)
        self.assertEqual(next_ids[:2], [right_id, left_id])
        self.assertNotIn(next_ids[2], (left_id, right_id))

        overlapping = tracker.update([moved_left, moved_left], 3)
        self.assertEqual(overlapping[0], left_id)
        self.assertNotEqual(overlapping[1], left_id)

    def test_retains_briefly_missing_tracks_and_expires_or_resets_them(self):
        tracker = ObjectTracker()
        detection = (1, [0, 0, 20, 20])
        ids = tracker.update([detection], 1)
        self.assertEqual(tracker.update([], 2), [])
        self.assertEqual(tracker.update([detection], 3), ids)

        new_ids = tracker.update([detection], 9)
        self.assertNotEqual(new_ids, ids)
        tracker.reset()
        self.assertNotIn(tracker.update([detection], 10)[0], ids + new_ids)
