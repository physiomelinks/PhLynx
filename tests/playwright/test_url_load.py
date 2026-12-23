import base64
import io
import json
import os
import time
import unittest
import zipfile

from playwright.sync_api import sync_playwright, expect

try:
    from .config import BASE_URL, HEADLESS_MODE, RESOURCE_PATH
    from .fixtures import APP_READY_TIMEOUT, CHAIN_NODES, node, use_test_defaults, workspace_url
except ImportError:
    from config import BASE_URL, HEADLESS_MODE, RESOURCE_PATH
    from fixtures import APP_READY_TIMEOUT, CHAIN_NODES, node, use_test_defaults, workspace_url


# The default module library's manifest, which the app reads before the library is ready.
MANIFEST_PATTERN = "**/manifests/index.json"

# Drop a binary file, given as base64, on the canvas, the way the OS would.
DROP_BINARY_FILE_JS = """
([name, base64]) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const transfer = new DataTransfer();
    transfer.items.add(new File([bytes], name, { type: 'application/zip' }));
    document.querySelector('.dnd-flow').dispatchEvent(
        new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true })
    );
}
"""


def delay_manifest(route):
    """Holds the module library's manifest back, so a URL load must wait for the library, then serves it."""
    time.sleep(3)
    route.fallback()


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
        use_test_defaults(context)
        return context.new_page()

    def test_workspace_json_base64(self):
        for manifest, answer in (("held back", delay_manifest), ("missing", lambda route: route.abort())):
            with self.subTest(manifest=manifest):
                page = self.new_page()
                page.route(MANIFEST_PATTERN, answer)
                page.goto(workspace_url())
                # The instances come once the module library has loaded, or failed to.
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

        # A real archive, PhLynx's export of the SN model: the instances come once the libraries have loaded.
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

    def test_failed_link_says_why(self):
        page = self.new_page()
        page.goto(BASE_URL + f"?open=omex#{base64.b64encode(b'not an archive').decode()}")
        toast = page.locator(".p-toast")
        expect(toast).to_contain_text("Failed to load from link", timeout=APP_READY_TIMEOUT)
        expect(toast).to_contain_text("is not a valid ZIP archive")

    def test_dropped_omex_with_params_for_id_json(self):
        # The SN archive with a libcuflynx 0.8 params_for_id beside it, dropped on the canvas: its range for
        # axon_SN/C replaces the archive's own slider, and its modifier entry, which has no slider, is reported.
        with open(os.path.join(RESOURCE_PATH, "workspace-omex.base64")) as f:
            archive = zipfile.ZipFile(io.BytesIO(base64.b64decode(f.read().strip())))
        params_for_id = {
            "version": 1,
            "params": [
                {"targets": ["axon_SN/C"], "min": 5, "max": 20},
                {"name": "stiffness", "modifies": ["soma_SN/C"], "min": 0.5, "max": 2},
            ],
        }
        rebuilt = io.BytesIO()
        with zipfile.ZipFile(rebuilt, "w") as out:
            for name in archive.namelist():
                content = archive.read(name)
                if name == "manifest.xml":
                    content = content.replace(
                        b"</omexManifest>",
                        b'  <content location="SN_params_for_id.json" format="application/json"/>\n</omexManifest>',
                    )
                out.writestr(name, content)
            out.writestr("SN_params_for_id.json", json.dumps(params_for_id))

        page = self.new_page()
        page.goto(BASE_URL)
        page.locator(".dnd-flow").wait_for(timeout=APP_READY_TIMEOUT)
        page.evaluate(DROP_BINARY_FILE_JS, ["SN.omex", base64.b64encode(rebuilt.getvalue()).decode()])
        toast = page.locator(".p-toast")
        expect(toast).to_contain_text("SN_params_for_id.json", timeout=APP_READY_TIMEOUT)
        expect(toast).to_contain_text("stiffness: modifies parameters through a function")
        page.get_by_role("button", name="Configure simulation settings").click()
        dialog = page.get_by_role("dialog", name="Simulation Settings")
        dialog.get_by_role("tab", name="Sliders & sweep").click()
        expect(page.get_by_test_id("param-min-C")).to_have_value("5")
        expect(page.get_by_test_id("param-max-C")).to_have_value("20")

if __name__ == '__main__':
    unittest.main()
