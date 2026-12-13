"""The provider review helper keeps the key out of the sandbox and bounds its evidence."""

import hashlib
import json
import sys
import tempfile
import unittest
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path

spec = spec_from_file_location(
    'provider_review', Path(__file__).parents[2] / 'review/provider/execute.py'
)
review = module_from_spec(spec)
spec.loader.exec_module(review)


def snapshot(directory):
    (directory / 'evidence.txt').write_text('evidence')
    digest = hashlib.sha256((directory / 'evidence.txt').read_bytes()).hexdigest()
    manifest = {
        'sources': [
            {'path': 'evidence.txt', 'sha256': digest, 'bytes': 8, 'status': 'available'}
        ]
    }
    (directory / 'manifest.json').write_text(json.dumps(manifest))
    return hashlib.sha256((directory / 'manifest.json').read_bytes()).hexdigest()


class DefinitionTest(unittest.TestCase):
    def test_the_definition_writes_only_the_named_files(self):
        with tempfile.TemporaryDirectory() as root:
            directory = Path(root) / 'definition'
            review.write_definition(directory, 'FROM base\n', {'review-adapter.py': 'pass\n'})
            self.assertEqual((directory / 'Dockerfile').read_text(), 'FROM base\n')
            self.assertEqual((directory / 'review-adapter.py').read_text(), 'pass\n')
            with self.assertRaises(ValueError):
                review.write_definition(directory, 'FROM base\n', {'../escape.py': 'x'})

    def test_the_provider_key_is_read_and_refuses_an_empty_value(self):
        with tempfile.TemporaryDirectory() as root:
            path = Path(root) / 'key'
            path.write_text('provider-key\n')
            self.assertEqual(review.read_provider_key(path), 'provider-key')
            path.write_text('\n')
            with self.assertRaises(ValueError):
                review.read_provider_key(path)


class EvidenceTest(unittest.TestCase):
    def test_the_inventory_matches_the_sealed_manifest(self):
        with tempfile.TemporaryDirectory() as root:
            directory = Path(root)
            sha = snapshot(directory)
            inventory = review.evidence_inventory(directory, sha)
            self.assertEqual([(path.name, size) for path, _digest, size in inventory], [
                ('evidence.txt', 8),
                ('manifest.json', (directory / 'manifest.json').stat().st_size),
            ])
            with self.assertRaises(ValueError):
                review.evidence_inventory(directory, 'f' * 64)

    def test_a_changed_snapshot_is_refused(self):
        with tempfile.TemporaryDirectory() as root:
            directory = Path(root)
            sha = snapshot(directory)
            (directory / 'evidence.txt').write_text('changed!')
            with self.assertRaises(ValueError):
                review.evidence_inventory(directory, sha)

    @unittest.skipIf(sys.platform == 'win32', 'symlink creation needs a POSIX platform')
    def test_a_redirected_evidence_path_is_refused(self):
        with tempfile.TemporaryDirectory() as root:
            directory = Path(root)
            sha = snapshot(directory)
            (directory / 'linked').symlink_to(directory / 'evidence.txt')
            with self.assertRaises(ValueError):
                review.evidence_inventory(directory, sha)


class EnvironmentTest(unittest.TestCase):
    def test_only_reviewer_variables_are_accepted(self):
        review.assert_environment({'ANTHROPIC_API_KEY': 'placeholder'})
        for value in (
            {'not a name': 'x'},
            {'CONTROLLER_RUNTIME_DIRECTORY': '/opt/malm/eval'},
            {'DATABASE_URL': 'postgres://'},
            {'ANTHROPIC_API_KEY': 1},
        ):
            with self.subTest(value=value), self.assertRaises(ValueError):
                review.assert_environment(value)


if __name__ == '__main__':
    unittest.main()
