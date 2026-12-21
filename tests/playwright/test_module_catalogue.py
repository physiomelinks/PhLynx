"""Available Modules from the module catalogue: groups by category, module files fetched only when needed, and saved
workspaces that pin the commits of the catalogue modules they use. The catalogue and the module files are the test
library repository's (tests/resources/library_repo), served by use_test_defaults."""

import json
import re
import unittest

from playwright.sync_api import expect, sync_playwright

try:
    from .config import HEADLESS_MODE
    from .fixtures import import_files, open_app, place_from_group, use_test_defaults
except ImportError:
    from config import HEADLESS_MODE
    from fixtures import import_files, open_app, place_from_group, use_test_defaults

MODULE_FILE = re.compile(r"^https://cdn\.jsdelivr\.net/gh/physiomelinks/physiome-modules@([0-9a-f]{40})/(.+)$")
CATALOGUE_COMMIT = "c" * 40
OLD_COMMIT = "a" * 40

# Stands in for the browser's save picker, keeping what the app writes.
CAPTURE_SAVE_JS = """
window.__saved = null;
window.showSaveFilePicker = async () => ({
    name: 'workspace.json',
    createWritable: async () => {
        const parts = [];
        return { write: async (part) => parts.push(part), close: async () => { window.__saved = await new Blob(parts).text() } };
    },
});
"""


class TestModuleCatalogue(unittest.TestCase):
    def setUp(self):
        self.playwright = sync_playwright().start()
        self.browser = self.playwright.chromium.launch(headless=HEADLESS_MODE)

    def tearDown(self):
        self.browser.close()
        self.playwright.stop()

    def new_page(self):
        """A page on the test catalogue that records the module files it asks for, as (commit, path)."""
        context = self.browser.new_context(viewport={"width": 1600, "height": 900})
        use_test_defaults(context)
        context.add_init_script(CAPTURE_SAVE_JS)
        page = context.new_page()
        page.fetched = []
        page.on("request", lambda request: (match := MODULE_FILE.match(request.url)) and page.fetched.append(match.groups()))
        return page

    def group(self, page, label):
        return page.locator(".mlc__group-header").filter(has_text=re.compile(rf"^\s*{re.escape(label)}\s*\d+\s*$"))

    def test_lists_the_catalogue_by_category_and_fetches_a_group_only_when_opened(self):
        page = self.new_page()
        open_app(page)
        for label, cards in [("bond_graph", None), ("heart", 3), ("vessels / microvasculature", None), ("vessels / properties", None)]:
            expect(self.group(page, label)).to_have_count(1)
            if cards:
                expect(self.group(page, label).locator(".mlc__group-count")).to_have_text(str(cards))
        # At start, only the repository's template.
        self.assertEqual(page.fetched, [(CATALOGUE_COMMIT, "manifests/template_modules.cellml")])

        self.group(page, "heart").click()
        card = page.locator(".mlc__card--draggable").filter(has_text="heart_new_valve")
        expect(card).to_be_visible()
        self.assertEqual(
            sorted(set(page.fetched[1:])),
            [(CATALOGUE_COMMIT, "modules/heart.json"), (CATALOGUE_COMMIT, "modules/heart_modules.cellml")],
        )
        self.assertNotIn((CATALOGUE_COMMIT, "modules/BG_modules.cellml"), page.fetched)

    def test_an_instance_array_fetches_the_catalogue_modules_it_names(self):
        page = self.new_page()
        open_app(page)
        rows = [{"name": "valve", "module_type": "heart_new_valve", "module_subtype": "vp", "inp_instances": [], "out_instances": []}]
        import_files(page, "Instance Array", {"name": "valve.json", "mimeType": "application/json", "buffer": json.dumps(rows).encode()})
        expect(page.locator(".vue-flow__node").filter(has_text="valve")).to_have_count(1)
        self.assertIn((CATALOGUE_COMMIT, "modules/heart_modules.cellml"), page.fetched)
        self.assertNotIn((CATALOGUE_COMMIT, "modules/BG_modules.cellml"), page.fetched)

    def test_a_saved_workspace_fetches_its_pinned_commit_when_reloaded(self):
        page = self.new_page()
        open_app(page)
        place_from_group(page, "heart", "heart_new_valve")
        page.keyboard.press("ControlOrMeta+s")
        page.wait_for_function("window.__saved !== null")
        saved = json.loads(page.evaluate("window.__saved"))
        self.assertEqual(
            saved["modulePins"],
            [
                {
                    "moduleRef": "heart_new_valve:vp",
                    "id": "physiome-modules:heart_new_valve/vp",
                    "github": "physiomelinks/physiome-modules",
                    "commit": CATALOGUE_COMMIT,
                    "files": {"config": "modules/heart.json", "cellml": "modules/heart_modules.cellml"},
                }
            ],
        )

        # Saved at an older commit, and without the module's math, so reloading has to fetch it there.
        saved["modulePins"][0]["commit"] = OLD_COMMIT
        store = saved["store"]
        store["availableMath"] = [entry for entry in store["availableMath"] if not entry[0].startswith("heart_modules.cellml:")]
        store["availableModules"] = [entry for entry in store["availableModules"] if entry[0] != "heart_new_valve:vp"]

        reloaded = self.new_page()
        open_app(reloaded)
        reloaded.locator(".file-io-buttons input[type=file][accept='.json']").set_input_files(
            {"name": "pinned.json", "mimeType": "application/json", "buffer": json.dumps(saved).encode()}
        )
        expect(reloaded.locator(".vue-flow__node").filter(has_text="heart_new_valve")).to_have_count(1)
        expect(reloaded.get_by_text(re.compile("lists newer commits of physiome-modules:heart_new_valve/vp"))).to_be_visible()
        self.assertIn((OLD_COMMIT, "modules/heart_modules.cellml"), reloaded.fetched)
        self.assertNotIn((CATALOGUE_COMMIT, "modules/heart_modules.cellml"), reloaded.fetched)
        # The module is back in the library, from the pinned commit, and its card can be dragged again.
        self.group(reloaded, "heart").click()
        expect(reloaded.locator(".mlc__card--draggable").filter(has_text="heart_new_valve")).to_be_visible()


if __name__ == "__main__":
    unittest.main()
