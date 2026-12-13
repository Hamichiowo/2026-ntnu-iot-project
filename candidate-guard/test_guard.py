import unittest
from unittest.mock import patch
import server
class GuardBoundaryTests(unittest.TestCase):
    def test_stale_signatures_fail_closed(self):
        with patch.object(server,'command',return_value='ClamAV 1.5.5/1/Sat Jan 01 00:00:00 2000'):
            with self.assertRaises(RuntimeError):server.scanner_version()
    def test_only_explicit_clean_is_accepted(self):
        for reply in ['stream: ERROR','UNKNOWN COMMAND','', 'stream: Heuristics.Limits.Exceeded FOUND']:
            with patch.object(server,'command',return_value=reply):
                with self.assertRaises((RuntimeError,server.UnsafeImage)):server.scan(b'test')
        with patch.object(server,'command',return_value='stream: OK'):server.scan(b'test')
if __name__=='__main__':unittest.main()
