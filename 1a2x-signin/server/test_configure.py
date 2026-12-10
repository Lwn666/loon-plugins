import importlib.util
import pathlib
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('configure', '/data/home/1a2x/configure.py')
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

class ConfigureTests(unittest.TestCase):
    def test_spaces_and_permissions(self):
        with tempfile.TemporaryDirectory() as d:
            dest = pathlib.Path(d) / 'private' / 'creds'
            with patch.object(m, 'DEST', dest), patch('os.isatty', return_value=True), patch('builtins.input', return_value='test@example.com'), patch('getpass.getpass', side_effect=['  secret  ', '  secret  ']):
                m.main()
            self.assertEqual(dest.read_text(), 'test@example.com\n  secret  \n')
            self.assertEqual(dest.stat().st_mode & 0o777, 0o600)
            self.assertEqual(dest.parent.stat().st_mode & 0o777, 0o700)

    def test_mismatch_does_not_overwrite(self):
        with tempfile.TemporaryDirectory() as d:
            dest = pathlib.Path(d) / 'creds'
            dest.write_text('unchanged')
            with patch.object(m, 'DEST', dest), patch('os.isatty', return_value=True), patch('builtins.input', return_value='test@example.com'), patch('getpass.getpass', side_effect=['one', 'two']):
                with self.assertRaises(SystemExit):
                    m.main()
            self.assertEqual(dest.read_text(), 'unchanged')

    def test_nontty_rejected(self):
        with patch('os.isatty', return_value=False):
            with self.assertRaises(SystemExit):
                m.main()

if __name__ == '__main__':
    unittest.main()
