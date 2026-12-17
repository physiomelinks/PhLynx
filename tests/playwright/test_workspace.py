import base64
import io
import json
import re
import unittest
import xml.etree.ElementTree as ET
import zipfile

from playwright.sync_api import sync_playwright, expect

try:
    from .config import HEADLESS_MODE
    from .fixtures import (
        CHAIN_NODES, DROP_CELLML_JS, centre, ghost_handle, node, open_app, open_chain, read_synthetic,
        undo_with_key, use_default_timeouts, wait_for_viewport,
    )
except ImportError:
    from config import HEADLESS_MODE
    from fixtures import (
        CHAIN_NODES, DROP_CELLML_JS, centre, ghost_handle, node, open_app, open_chain, read_synthetic,
        undo_with_key, use_default_timeouts, wait_for_viewport,
    )


NODE = ".vue-flow__node"
EDGE = ".vue-flow__edge"
SELECTED_NODE = ".vue-flow__node.selected"
VIEWPORT = ".vue-flow__transformationpane"

# The chain workspace's three instances, joined source -> relay -> sink.
SOURCE, RELAY, SINK = CHAIN_NODES
FIXTURE_NODE_COUNT = len(CHAIN_NODES)

READ_TRANSFORM_JS = """
(selector) => {
    const m = new DOMMatrix(getComputedStyle(document.querySelector(selector)).transform);
    return { x: m.e, y: m.f, zoom: m.a };
}
"""


# Stand in for the browser's save picker: record each call, then cancel as the user would.
RECORD_SAVE_PICKER_JS = """
window.__savePickerCalls = 0;
window.showSaveFilePicker = async () => {
    window.__savePickerCalls += 1;
    throw new DOMException('cancelled', 'AbortError');
};
"""


# Stand in for the browser's save picker: give a file whose contents are kept, base64, in window.__savedBase64.
CAPTURE_SAVE_PICKER_JS = """
window.showSaveFilePicker = async ({ suggestedName }) => ({
    name: suggestedName,
    createWritable: async () => ({
        write: async (blob) => {
            const bytes = new Uint8Array(await blob.arrayBuffer());
            let text = '';
            for (const byte of bytes) text += String.fromCharCode(byte);
            window.__savedBase64 = btoa(text);
        },
        close: async () => {},
    }),
});
"""


def transform(page, selector=VIEWPORT):
    return page.evaluate(READ_TRANSFORM_JS, selector)


def wait_for_transform_change(page, before, key):
    """Wait for the viewport transform's `key` (x, y or zoom) to differ from its value in `before`."""
    page.wait_for_function(
        """([selector, key, previous]) => {
            const m = new DOMMatrix(getComputedStyle(document.querySelector(selector)).transform);
            const now = { x: m.e, y: m.f, zoom: m.a };
            return Math.abs(now[key] - previous) > 0.001;
        }""",
        arg=[VIEWPORT, key, before[key]],
    )
    return transform(page)


def settled_transform(page):
    """The viewport transform once it has held still (pan, zoom and fit animations done)."""
    wait_for_viewport(page)
    return transform(page)


def drag(page, start, end, steps=15):
    page.mouse.move(*start)
    page.mouse.down()
    page.mouse.move(*end, steps=steps)
    page.mouse.up()


def box_around(page, names, margin=30):
    """Screen rectangle (left, top, right, bottom) that just encloses the named nodes."""
    boxes = [node(page, n).bounding_box() for n in names]
    return (
        min(b["x"] for b in boxes) - margin,
        min(b["y"] for b in boxes) - margin,
        max(b["x"] + b["width"] for b in boxes) + margin,
        max(b["y"] + b["height"] for b in boxes) + margin,
    )


def shift_drag_select(page, names):
    """Drag a selection box (Shift + drag on the pane) around the named instances."""
    settled_transform(page)
    left, top, right, bottom = box_around(page, names)
    page.mouse.move(left, top)
    page.keyboard.down("Shift")
    # Vue Flow only starts a selection box once it has seen Shift and marked the pane.
    expect(page.locator(".vue-flow__pane.selection")).to_be_attached()
    page.mouse.down()
    page.mouse.move(right, bottom, steps=15)
    page.mouse.up()
    page.keyboard.up("Shift")


def connect(page, source, target, steps=15):
    """Drags a connection from one handle to another, letting go only once Vue Flow takes the target as valid."""
    page.mouse.move(*centre(source.bounding_box()))
    page.mouse.down()
    page.mouse.move(*centre(target.bounding_box()), steps=steps)
    expect(target).to_have_class(re.compile(r"\bvalid\b"))
    page.mouse.up()


def all_nodes_inside_canvas(page):
    return page.evaluate(
        """() => {
            const canvas = document.querySelector('.vue-flow').getBoundingClientRect();
            return [...document.querySelectorAll('.vue-flow__node')].every((node) => {
                const r = node.getBoundingClientRect();
                return r.left >= canvas.left && r.top >= canvas.top
                    && r.right <= canvas.right && r.bottom <= canvas.bottom;
            });
        }"""
    )


class TestWorkspaceCanvas(unittest.TestCase):

    def setUp(self):
        self.playwright = sync_playwright().start()
        self.browser = self.playwright.chromium.launch(headless=HEADLESS_MODE)
        # A fixed, roomy viewport keeps the canvas layout identical between runs and machines.
        self.context = self.browser.new_context(viewport={"width": 1600, "height": 900})
        use_default_timeouts(self.context)
        self.page = self.context.new_page()

    def tearDown(self):
        self.context.close()
        self.browser.close()
        self.playwright.stop()

    # ---------- helpers -----------

    def open_workspace(self):
        """Load the three-instance fixture and wait for the canvas to render it."""
        open_chain(self.page)
        # Let the initial fit-view finish so tests start from a stable viewport.
        return settled_transform(self.page)

    def open_empty_workspace(self):
        """Open the app with nothing loaded and wait until CellML files can be imported."""
        # A dropped CellML file waits for the built-in library, so wait for it first.
        open_app(self.page)

    def drop_cellml(self, name):
        self.page.evaluate(DROP_CELLML_JS, [name, read_synthetic(name).decode()])

    # ---------- zoom, fit view and minimap -----------

    def test_zoom_buttons_change_scale(self):
        page = self.page
        start = self.open_workspace()

        page.locator(".vue-flow__controls-zoomin").click()
        zoomed_in = wait_for_transform_change(page, start, "zoom")
        self.assertGreater(zoomed_in["zoom"], start["zoom"])

        zoomed_in = settled_transform(page)
        page.locator(".vue-flow__controls-zoomout").click()
        page.locator(".vue-flow__controls-zoomout").click()
        zoomed_out = wait_for_transform_change(page, zoomed_in, "zoom")
        self.assertLess(zoomed_out["zoom"], zoomed_in["zoom"])
        self.assertLess(settled_transform(page)["zoom"], start["zoom"])

    def test_fit_view_brings_all_nodes_back_into_view(self):
        page = self.page
        start = self.open_workspace()

        # Zoom in on the canvas and pan so the nodes are pushed out of view.
        page.locator(".vue-flow__controls-zoomin").click()
        page.locator(".vue-flow__controls-zoomin").click()
        zoomed = settled_transform(page)
        self.assertGreater(zoomed["zoom"], start["zoom"])
        drag(page, (1100, 300), (1500, 700))
        panned = wait_for_transform_change(page, zoomed, "x")
        self.assertNotEqual(panned["x"], zoomed["x"])
        self.assertFalse(all_nodes_inside_canvas(page))

        page.locator(".vue-flow__controls-fitview").click()
        settled_transform(page)
        self.assertTrue(all_nodes_inside_canvas(page))

    def test_minimap_drag_pans_viewport(self):
        page = self.page
        start = self.open_workspace()

        minimap = page.locator(".vue-flow__minimap")
        expect(minimap).to_be_visible()
        expect(minimap.locator(".vue-flow__minimap-node")).to_have_count(FIXTURE_NODE_COUNT)
        x, y = centre(minimap.bounding_box())
        drag(page, (x, y), (x + 20, y - 15), steps=15)

        moved = wait_for_transform_change(page, start, "x")
        self.assertNotEqual((moved["x"], moved["y"]), (start["x"], start["y"]))
        self.assertAlmostEqual(moved["zoom"], start["zoom"], places=3)

    # ---------- selection, delete and undo -----------

    def test_shift_drag_selects_multiple_instances(self):
        page = self.page
        self.open_workspace()

        shift_drag_select(page, [SOURCE, RELAY])

        expect(page.locator(SELECTED_NODE)).to_have_count(2)
        expect(node(page, SINK)).not_to_have_class("selected")

    def test_modifier_click_adds_instances_to_selection(self):
        page = self.page
        self.open_workspace()

        # Vue Flow's multi-selection key is Ctrl (Cmd on macOS); Shift is for the selection box.
        node(page, SOURCE).click(position={"x": 60, "y": 55})
        expect(page.locator(SELECTED_NODE)).to_have_count(1)
        node(page, RELAY).click(modifiers=["ControlOrMeta"], position={"x": 60, "y": 55})

        expect(page.locator(SELECTED_NODE)).to_have_count(2)

    def test_select_all_delete_and_undo(self):
        page = self.page
        self.open_workspace()

        page.locator(".vue-flow__pane").click(position={"x": 1100, "y": 300})
        expect(page.locator(SELECTED_NODE)).to_have_count(0)
        page.keyboard.press("ControlOrMeta+a")
        expect(page.locator(SELECTED_NODE)).to_have_count(FIXTURE_NODE_COUNT)

        page.keyboard.press("Delete")
        expect(page.locator(NODE)).to_have_count(0)

        undo_with_key(page)
        expect(page.locator(NODE)).to_have_count(FIXTURE_NODE_COUNT)
        expect(page.locator(EDGE)).to_have_count(2)

    def test_delete_selected_subset_and_undo(self):
        page = self.page
        self.open_workspace()

        shift_drag_select(page, [SOURCE, RELAY])
        expect(page.locator(SELECTED_NODE)).to_have_count(2)

        page.keyboard.press("Delete")
        expect(page.locator(NODE)).to_have_count(1)
        expect(node(page, SINK)).to_be_visible()

        undo_with_key(page)
        expect(page.locator(NODE)).to_have_count(FIXTURE_NODE_COUNT)

    # ---------- dropping CellML files -----------

    def test_drop_cellml_file_with_connections_creates_nodes(self):
        page = self.page
        self.open_empty_workspace()
        expect(page.locator(NODE)).to_have_count(0)

        self.drop_cellml("chain.cellml")

        expect(page.locator(NODE).first).to_be_visible()
        self.assertGreater(page.locator(NODE).count(), 0)
        expect(page.locator(EDGE).first).to_be_attached()

    def test_drop_cellml_file_onto_populated_workspace_asks_overwrite_or_add(self):
        page = self.page
        self.open_workspace()

        self.drop_cellml("chain.cellml")
        dialog = page.get_by_role("alertdialog")
        expect(dialog).to_contain_text("Workspace Not Empty")
        dialog.get_by_role("button", name="Overwrite").click()
        expect(dialog).to_be_hidden()

        # The fixture's instances are replaced, not added to: appending would leave duplicates (6 nodes).
        expect(page.locator(NODE)).to_have_count(FIXTURE_NODE_COUNT)
        expect(node(page, SOURCE)).to_have_count(1)
        expect(page.locator(NODE).filter(has_text="chain.cellml")).to_have_count(FIXTURE_NODE_COUNT)

    def test_add_to_workspace_keeps_the_workspace_state(self):
        page = self.page
        self.open_workspace()

        session_name = page.locator(".session-name")
        session_name.dblclick()
        session_name.locator("input").fill("Kept session")
        session_name.locator("input").press("Enter")
        expect(session_name).to_contain_text("Kept session")

        self.drop_cellml("chain.cellml")
        dialog = page.get_by_role("alertdialog")
        dialog.get_by_role("button", name="Add to Workspace").click()
        expect(dialog).to_be_hidden()

        # Added beside the workspace rather than over a cleared one, so what the workspace held stays.
        expect(page.locator(NODE)).to_have_count(2 * FIXTURE_NODE_COUNT)
        expect(session_name).to_contain_text("Kept session")

    # ---------- connecting handles -----------

    def test_connecting_handles_on_different_instances_adds_edge(self):
        page = self.page
        self.open_workspace()

        connect(page, ghost_handle(page, SINK, "right"), ghost_handle(page, SOURCE, "left"))

        expect(page.locator(EDGE)).to_have_count(3)

    def test_connecting_handles_on_the_same_instance_adds_no_edge(self):
        page = self.page
        self.open_workspace()

        start = centre(ghost_handle(page, RELAY, "right").bounding_box())
        drag(page, start, centre(ghost_handle(page, RELAY, "left").bounding_box()))

        # Move off the canvas handles, then confirm no edge appeared.
        page.mouse.move(1100, 300)
        expect(page.locator(".vue-flow__connection-path")).to_have_count(0)
        expect(page.locator(EDGE)).to_have_count(2)


    # ---------- keyboard shortcuts -----------

    def test_save_shortcut_saves_a_populated_workspace(self):
        page = self.page
        page.add_init_script(RECORD_SAVE_PICKER_JS)
        self.open_workspace()

        page.locator(".vue-flow__pane").click(position={"x": 1100, "y": 300})
        page.keyboard.press("ControlOrMeta+s")

        page.wait_for_function("() => window.__savePickerCalls === 1")

    def test_save_shortcut_does_nothing_on_an_empty_workspace(self):
        page = self.page
        page.add_init_script(RECORD_SAVE_PICKER_JS)
        self.open_empty_workspace()

        page.locator(".vue-flow__pane").click(position={"x": 1100, "y": 300})
        page.keyboard.press("ControlOrMeta+s")

        # The save button is disabled on an empty canvas, and so is its shortcut.
        expect(page.locator("button:has(.pi-save)")).to_be_disabled()
        self.assertEqual(page.evaluate("window.__savePickerCalls"), 0)

    # ---------- importing module configs -----------

    def test_refuses_a_module_config_whose_multi_port_circulatory_autogen_refuses(self):
        page = self.page
        self.open_empty_workspace()
        port = {"port_type": "vessel_port", "variables": ["q_in", "p"], "multi_port": ["sum"]}
        config = [{
            "module_type": "mixer", "module_subtype": "simple", "module_format": "cellml",
            "component_file": "mixer.cellml", "component_type": "mixer",
            "entrance_ports": [port], "exit_ports": [], "general_ports": [], "variables_and_units": [],
        }]

        page.locator(".file-io-buttons .p-splitbutton").first.locator(".p-splitbutton-dropdown").click()
        page.get_by_role("menuitem", name="Module Config", exact=True).click()
        dialog = page.locator(".p-dialog").filter(has=page.locator("input[type=file]"))
        dialog.locator("input[type=file]").set_input_files(
            {"name": "mixer_config.json", "mimeType": "application/json", "buffer": json.dumps(config).encode()})
        dialog.locator(".p-dialog-footer button").filter(has_text=re.compile(r"^Import$")).click()

        # The toast gives circulatory_autogen's own message, and the module stays out of the library.
        expect(page.locator(".p-toast-message").filter(has_text="Module Configs Not Loaded")).to_contain_text(
            'module config entry (mixer, simple): port "vessel_port" has a list-form multi_port ["sum"] of length 1, '
            'but 2 variables ["q_in","p"]. The list must have one entry per port variable.')
        page.get_by_placeholder("Search Library…").fill("mixer")
        expect(page.get_by_text("No modules match 'mixer'")).to_be_visible()

    def test_refuses_a_module_config_physiome_schemas_refuses_in_any_entry(self):
        page = self.page
        self.open_empty_workspace()
        entry = {
            "module_type": "mixer", "module_subtype": "simple", "module_format": "cellml",
            "component_file": "mixer.cellml", "component_type": "mixer",
            "entrance_ports": [{"port_type": "vessel_port", "variables": ["q_in"]}], "exit_ports": [],
            "variables_and_units": [["q_in", "m3_per_s", "access", "variable"]],
        }
        config = [entry, {**entry, "module_subtype": "leaky", "variables_and_units": [["q_in", "m3_per_s", "public", "variable"]]}]

        page.locator(".file-io-buttons .p-splitbutton").first.locator(".p-splitbutton-dropdown").click()
        page.get_by_role("menuitem", name="Module Config", exact=True).click()
        dialog = page.locator(".p-dialog").filter(has=page.locator("input[type=file]"))
        dialog.locator("input[type=file]").set_input_files(
            {"name": "mixer_config.json", "mimeType": "application/json", "buffer": json.dumps(config).encode()})

        # The second entry's problem is named, and nothing is staged to import.
        expect(page.locator(".p-toast-message").filter(has_text="Nothing Added")).to_contain_text(
            "This module config doesn't follow physiome_schemas v0.2.0, which circulatory_autogen reads: "
            'entry 2 (mixer leaky) variables_and_units[0][2] is "public", not one of "access", "no_access".')
        expect(dialog.locator(".p-dialog-footer button").filter(has_text=re.compile(r"^Import$"))).to_be_disabled()

    # ---------- export -----------

    def test_cuflynx_export_carries_a_study_manifest_naming_its_model(self):
        page = self.page
        page.add_init_script(CAPTURE_SAVE_PICKER_JS)
        self.open_workspace()

        page.locator(".file-io-buttons .p-splitbutton").nth(1).locator(".p-splitbutton-dropdown").click()
        page.get_by_role("menuitem", name="CUFLynx", exact=True).click()
        page.wait_for_function("window.__savedBase64 !== undefined")
        archive = zipfile.ZipFile(io.BytesIO(base64.b64decode(page.evaluate("window.__savedBase64"))))

        manifest = ET.fromstring(archive.read("manifest.xml"))
        studies = [c.get("location") for c in manifest if c.get("format") == "application/x.vnd.cuflynx-study+json"]
        self.assertEqual(len(studies), 1)
        study = json.loads(archive.read(studies[0]))
        self.assertEqual(study["schema"], 1)
        # The model it names is the one the SED-ML runs, and the archive holds it.
        self.assertIn(f'source="{study["model"]}"', archive.read("document.sedml").decode())
        self.assertIn(study["model"], archive.namelist())
        self.assertEqual(study["solver_info"]["solver"], "CVODE_libopencor")


if __name__ == '__main__':
    unittest.main()
