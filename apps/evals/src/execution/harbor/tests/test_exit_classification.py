"""A failed agent is named after what ended it, not after any text it printed."""

import json
import tempfile
import unittest
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
from types import SimpleNamespace

from harbor.agents.installed.base import ApiRateLimitError, NonZeroAgentExitCodeError

spec = spec_from_file_location('agents', Path(__file__).parent.parent / 'harbor-agents.py')
module = module_from_spec(spec)
spec.loader.exec_module(module)

PLAN_STATE = json.dumps(
    {'type': 'rate_limit_event', 'rate_limit_info': {'status': 'allowed'}}, separators=(',', ':')
)
AGENTS = [
    (module.DirectClaudeCode, 'claude-haiku-4-5-20251001'),
    (module.PreparedCodex, 'gpt-6-luna'),
    (module.PreinstalledOpenCode, 'deepseek/deepseek-flash'),
]


class ExitClassificationTest(unittest.IsolatedAsyncioTestCase):
    async def failure(self, agent, return_code, stdout):
        async def run(**_):
            return SimpleNamespace(return_code=return_code, stdout=stdout, stderr=None)

        with self.assertRaises(NonZeroAgentExitCodeError) as raised:
            await agent._exec(SimpleNamespace(exec=run), 'agent')
        return raised.exception

    async def test_each_agent(self):
        cases = [
            ('a routine plan event', 1, PLAN_STATE, NonZeroAgentExitCodeError),
            ('SIGTERM while a page mentions a rate limit', 143, 'rate limit docs', NonZeroAgentExitCodeError),
            ('SIGKILL', 137, PLAN_STATE, NonZeroAgentExitCodeError),
            ('a signal as a negative code', -1, 'rate limit docs', NonZeroAgentExitCodeError),
            ('a real rate limit', 1, f'{PLAN_STATE}\nAPI Error: Rate limit reached', ApiRateLimitError),
        ]
        with tempfile.TemporaryDirectory() as directory:
            for cls, model in AGENTS:
                agent = cls(logs_dir=Path(directory), model_name=model)
                for name, return_code, stdout, expected in cases:
                    with self.subTest(agent=cls.__name__, case=name):
                        error = await self.failure(agent, return_code, stdout)
                        self.assertIs(type(error), expected)
                        self.assertIn(f'Command failed (exit {return_code})', str(error))


if __name__ == '__main__':
    unittest.main()
