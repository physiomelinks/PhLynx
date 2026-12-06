import os
import time
import unittest

from playwright.sync_api import sync_playwright, expect

try:
    from .config import BASE_URL, HEADLESS_MODE, RESOURCE_PATH
    from .fixtures import APP_READY_TIMEOUT, CHAIN_NODES, node, use_default_timeouts, workspace_url
except ImportError:
    from config import BASE_URL, HEADLESS_MODE, RESOURCE_PATH
    from fixtures import APP_READY_TIMEOUT, CHAIN_NODES, node, use_default_timeouts, workspace_url


MANIFEST_PATTERN = "**/manifests/vitalworkshop.json"


def delay_manifest(route):
    # Hold the manifest back so the built-in library always loads first, reproducing the URL load race.
    time.sleep(3)
    route.continue_()


class TestLoadViaUrl(unittest.TestCase):

    def setUp(self):
        # Cleanups, which run last first, so each test's contexts close before the browser does.
        self.playwright = sync_playwright().start()
        self.addCleanup(self.playwright.stop)
        self.browser = self.playwright.chromium.launch(headless=HEADLESS_MODE)
        self.addCleanup(self.browser.close)

    def new_page(self):
        """A page in a context of its own, so nothing one load leaves behind reaches another."""
        context = self.browser.new_context()
        self.addCleanup(context.close)
        use_default_timeouts(context)
        return context.new_page()

    def test_workspace_json_base64(self):
        for manifest, answer in (("held back", delay_manifest), ("missing", lambda route: route.abort())):
            with self.subTest(manifest=manifest):
                page = self.new_page()
                page.route(MANIFEST_PATTERN, answer)
                page.goto(workspace_url())
                # The instances come once the built-in library has loaded.
                expect(node(page, CHAIN_NODES[0])).to_be_visible(timeout=APP_READY_TIMEOUT)
                for name in CHAIN_NODES:
                    expect(node(page, name)).to_be_visible()
                expect(page.locator(".vue-flow__edge-interaction")).to_have_count(2)

    def test_workspace_omex_base64(self):
        page = self.new_page()
        page.route(MANIFEST_PATTERN, delay_manifest)
        with open(os.path.join(RESOURCE_PATH, "workspace-omex.base64")) as f:
            workspace_omex = f.read().strip()
        page.goto(BASE_URL + f"?open=omex#{workspace_omex}")

        # A real archive, PhLynx's export of the SN model: the instances come once the built-in library has loaded.
        expect(node(page, "var_SN")).to_be_visible(timeout=APP_READY_TIMEOUT)
        for name in ("axon_SN", "soma_SN"):
            expect(node(page, name)).to_be_visible()
        expect(page.locator(".vue-flow__edge-interaction")).to_have_count(2)
        page.get_by_role("button", name="Configure simulation settings").click()
        dialog = page.get_by_role("dialog", name="Simulation Settings")
        # The archive's plot, slider and time course come in, each on its own tab.
        expect(dialog.get_by_role("region", name="Plot 1", exact=True)).to_contain_text("axon_SN/V")
        dialog.get_by_role("tab", name="Sliders & sweep").click()
        expect(page.get_by_test_id("param-min-C")).to_have_value("9")
        expect(page.get_by_test_id("param-default-C")).to_have_value("10")
        expect(page.get_by_test_id("param-max-C")).to_have_value("11")
        dialog.get_by_role("tab", name="Solver").click()
        expect(page.get_by_test_id("sim-initial-point")).to_have_value("0")
        expect(page.get_by_test_id("sim-starting-point")).to_have_value("0")
        expect(page.get_by_test_id("sim-ending-point")).to_have_value("20")
        expect(page.get_by_test_id("sim-point-interval")).to_have_value("0.001")
        dialog.get_by_role("button", name="Save", exact=True).click()
        expect(dialog).to_be_hidden()

if __name__ == '__main__':
    unittest.main()
