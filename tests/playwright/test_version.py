import re
import unittest

from playwright.sync_api import sync_playwright, expect

try:
    from .config import HEADLESS_MODE
    from .fixtures import open_app, use_default_timeouts
except ImportError:
    from config import HEADLESS_MODE
    from fixtures import open_app, use_default_timeouts


class TestVersionInformation(unittest.TestCase):

    def setUp(self):
        self.playwright = sync_playwright().start()
        self.browser = self.playwright.chromium.launch(headless=HEADLESS_MODE)
        self.context = self.browser.new_context()
        use_default_timeouts(self.context)
        self.page = self.context.new_page()

    def tearDown(self):
        self.context.close()
        self.browser.close()
        self.playwright.stop()

    def test_version(self):
        page = self.page
        open_app(page)
        phlynx_version_regex = re.compile(r"^PhLynx v[\d]+\.[\d]+\.[\d]+[\*]?$")
        version_regex = re.compile(r"^v[\d]+\.[\d]+\.[\d]+[\*]?$")

        main_version = page.get_by_test_id("app-version")
        expect(main_version).to_have_text(phlynx_version_regex)
        page.get_by_role("link", name="About").click()
        version_chip = page.get_by_test_id("build-version")
        expect(version_chip).to_have_text(version_regex)

if __name__ == '__main__':
    unittest.main()

