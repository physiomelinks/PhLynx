import base64
import io
import json
import os
import re
import time
import unittest
import zipfile

from playwright.sync_api import sync_playwright, expect

try:
    from .config import BASE_URL, HEADLESS_MODE, RESOURCE_PATH
    from .fixtures import APP_READY_TIMEOUT, CHAIN_NODES, node, use_default_timeouts, workspace_url
except ImportError:
    from config import BASE_URL, HEADLESS_MODE, RESOURCE_PATH
    from fixtures import APP_READY_TIMEOUT, CHAIN_NODES, node, use_default_timeouts, workspace_url


MANIFEST_PATTERN = "**/manifests/vitalworkshop.json"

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
    # Hold the manifest back so the built-in library always loads first, reproducing the URL load race.
    time.sleep(3)
    route.continue_()


class TestLoadViaUrl(unittest.TestCase):

    def test_workspace_json_base64(self):
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=HEADLESS_MODE)

            context = browser.new_context()
            use_default_timeouts(context)
            page = context.new_page()
            page.route(MANIFEST_PATTERN, delay_manifest)
            page.goto(workspace_url())

            # ---------- START -----------
            # The instances come once the built-in library has loaded.
            expect(node(page, CHAIN_NODES[0])).to_be_visible(timeout=APP_READY_TIMEOUT)
            for name in CHAIN_NODES:
                expect(node(page, name)).to_be_visible()
            expect(page.locator(".vue-flow__edge-interaction")).to_have_count(2)
            page.close()
            # ----------- END ------------

            context.close()
            browser.close()

    def test_workspace_json_base64_without_manifest(self):
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=HEADLESS_MODE)

            context = browser.new_context()
            use_default_timeouts(context)
            page = context.new_page()
            page.route(MANIFEST_PATTERN, lambda route: route.abort())
            page.goto(workspace_url())

            # ---------- START -----------
            # The instances come once the built-in library has loaded.
            expect(node(page, CHAIN_NODES[0])).to_be_visible(timeout=APP_READY_TIMEOUT)
            for name in CHAIN_NODES:
                expect(node(page, name)).to_be_visible()
            page.close()
            # ----------- END ------------

            context.close()
            browser.close()

    def test_workspace_omex_base64(self):
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=HEADLESS_MODE)

            context = browser.new_context()
            use_default_timeouts(context)
            page = context.new_page()
            page.route(MANIFEST_PATTERN, delay_manifest)

            with open(os.path.join(RESOURCE_PATH, "workspace-omex.base64")) as f:
                workspace_omex = f.read().strip()

            page.goto(BASE_URL + f"?open=omex#{workspace_omex}")

            # ---------- START -----------
            # A real archive, PhLynx's export of the SN model: the instances come once the built-in library has loaded.
            expect(page.get_by_text("SN_varicositycell_modules.cellmlvar_SN")).to_be_visible(timeout=APP_READY_TIMEOUT)
            page.get_by_text("SN_varicositycell_modules.cellmlvar_SN").click()
            expect(page.get_by_text("SN_axoncell_modules.cellmlaxon_SN")).to_be_visible()
            expect(page.get_by_text("SN_somacell_modules.cellmlsoma_SN")).to_be_visible()
            expect(page.locator("svg:nth-child(3) > .vue-flow__edge > .vue-flow__edge-interaction")).to_be_visible()
            expect(page.locator(".vue-flow__edge-interaction").first).to_be_visible()
            expect(page.get_by_role("main")).to_contain_text("var_SN")
            expect(page.get_by_role("main")).to_contain_text("axon_SN")
            expect(page.get_by_role("main")).to_contain_text("soma_SN")
            page.get_by_role("button", name="Configure simulation settings").click()
            dialog = page.get_by_role("dialog", name="Simulation Settings")
            # The archive's plot, slider and time course come in, each on its own tab.
            expect(dialog.get_by_role("region", name="Plot 1", exact=True)).to_contain_text("axon_SN/V")
            dialog.get_by_role("tab", name="Sliders & sweep").click()
            expect(page.get_by_test_id("param-min-C")).to_have_value("9");
            expect(page.get_by_test_id("param-default-C")).to_have_value("10");
            expect(page.get_by_test_id("param-max-C")).to_have_value("11");
            dialog.get_by_role("tab", name="Solver").click()
            expect(page.get_by_test_id("sim-initial-point")).to_have_value("0");
            expect(page.get_by_test_id("sim-starting-point")).to_have_value("0");
            expect(page.get_by_test_id("sim-ending-point")).to_have_value("20");
            expect(page.get_by_test_id("sim-point-interval")).to_have_value("0.001");
            dialog.get_by_role("button", name="Save", exact=True).click()
            page.locator(".vue-flow__pane").click()
            # ----------- END ------------

            context.close()
            browser.close()

    def test_dropped_omex_with_params_for_id_json(self):
        # The SN archive with a libcuflynx 0.8 params_for_id beside it, dropped on the canvas (a URL load shows no
        # toasts): its range for axon_SN/C replaces the archive's own slider, and its modifier entry, which has no
        # slider, is reported.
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

        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=HEADLESS_MODE)

            context = browser.new_context()
            use_default_timeouts(context)
            page = context.new_page()
            page.goto(BASE_URL)

            # ---------- START -----------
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
            # ----------- END ------------

            context.close()
            browser.close()


if __name__ == '__main__':
    unittest.main()
