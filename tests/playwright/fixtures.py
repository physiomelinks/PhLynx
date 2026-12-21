"""Shared waits, in-page scripts and helpers, and the synthetic workspaces and toy model the end-to-end tests load."""
import base64
import gzip
import json
import os
import re
import unittest
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import expect

try:
    from .config import BASE_URL, RESOURCE_PATH
except ImportError:
    from config import BASE_URL, RESOURCE_PATH


# How long the app may take to mount and load its libraries. Long, since a CI runner shares its CPUs
# between several tests at once; every wait for the app to be ready uses it.
APP_READY_TIMEOUT = 60000
# The default for every other wait. Playwright's own 5 s is too short under the same load.
DEFAULT_TIMEOUT = 15000
# How long the CellDL editor may take to draw or convert a diagram, and the simulator to finish a run.
DIAGRAM_TIMEOUT = 90000
SIMULATION_TIMEOUT = 120000

SYNTHETIC_PATH = os.path.join(RESOURCE_PATH, "synthetic")
# Three instances, source -> relay -> sink, made by the app from synthetic/chain.cellml
# (see build_synthetic_fixtures.py). Each relaxes towards the one before it, so at t = 1:
# source/x = e^-2, relay/y = e^-1 - e^-2 and sink/z = e^-1 - relay/y.
CHAIN_WORKSPACE = "chain-workspace.json"
CHAIN_NODES = ("source", "relay", "sink")


def read_synthetic(name):
    """Reads a file from tests/resources/synthetic."""
    with open(os.path.join(SYNTHETIC_PATH, name), "rb") as f:
        return f.read()


def workspace_payload(name=CHAIN_WORKSPACE):
    """Encodes a synthetic workspace as ?open=workspace_json takes it: gzipped, then base64."""
    return base64.b64encode(gzip.compress(read_synthetic(name))).decode()


def workspace_url(name=CHAIN_WORKSPACE):
    """The URL that opens a synthetic workspace."""
    return BASE_URL + "?open=workspace_json#" + workspace_payload(name)


def read_workspace(name=CHAIN_WORKSPACE):
    """Reads a synthetic workspace, for a test to change before opening it with workspace_url_of."""
    return json.loads(read_synthetic(name))


def workspace_url_of(workspace):
    """The URL that opens a workspace given as a dict."""
    return BASE_URL + "?open=workspace_json#" + base64.b64encode(gzip.compress(json.dumps(workspace).encode())).decode()


# ---------- the app, read and driven from in-page scripts -----------

# Automated browsers skip the isolation service worker unless they opt in (see public/coi-config.js).
OPT_IN_TO_ISOLATION = "localStorage.setItem('phlynx.isolateUnderAutomation', 'true')"
# Gives the page importAppModule('/src/...'), for in-page scripts to use in place of import('/src/...'). Once the dev
# server has hot-reloaded a module it serves it as /src/...?t=<time>, and the browser counts each URL as its own
# module: a bare import would get a second copy, with state apart from the app's (its settings, its simulator).
# importAppModule takes the URL the app loaded, read from the page's resource timings, kept beyond the default 250.
# A module the app hasn't loaded yet is imported as is.
TRACK_APP_MODULES = """
performance.setResourceTimingBufferSize(10000)
window.importAppModule = (path) => {
  const loaded = performance.getEntriesByType('resource').map((entry) => new URL(entry.name))
    .filter((url) => url.pathname === path && [...url.searchParams.keys()].every((key) => key === 't'))
  return import(loaded.length ? loaded[loaded.length - 1].href : path)
}
"""
# Whether the page comes from Vite's dev server, which serves the app's source modules.
IS_DEV_SERVER = (
    "fetch('/@vite/client').then((response) => response.ok"
    " && /javascript/.test(response.headers.get('content-type') ?? ''), () => false)"
)
# The app's Pinia stores, for in-page scripts: store_js('library') is the library store.
STORES_JS = "document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s"


def store_js(name):
    """An in-page expression for one of the app's Pinia stores, by its id."""
    return f"{STORES_JS}.get('{name}')"


def store(page, name):
    """A handle on one of the app's Pinia stores, to evaluate scripts against: the store is their first argument."""
    return page.evaluate_handle(store_js(name))


SIMULATOR_STATUS = "document.querySelector('#app')?.__vue_app__?._context?.provides?.$libopencor?.status"
SIMULATOR_READY = f"{SIMULATOR_STATUS} === 'ready'"
RESULTS_STORE = store_js("simulationResults")
# Whether the latest run has ended, however it ended.
RUN_ENDED = f"['done', 'error', 'blocked'].includes({RESULTS_STORE}.status)"
# A short simulation, so a test doesn't wait on the default 10 s of model time.
SHORT_SIMULATION = f"{store_js('simulationSettings')}.setSimulationSettings({{ endingPoint: 1, pointInterval: 0.01 }})"

# Fails an in-page script that hasn't finished in time, rather than letting the test hang.
WITHIN_A_MINUTE = (
    "(script) => Promise.race([script(), new Promise((resolve, reject) =>"
    " setTimeout(() => reject(new Error('The in-page script took over a minute.')), 60000))])"
)


def evaluate_within_a_minute(page, script):
    """Runs an async in-page script, failing it after a minute."""
    return page.evaluate(f"({WITHIN_A_MINUTE})({script})")


def skip_unless_dev_server(page):
    """Skips a test, or a class's tests from setUpClass, that imports the app's source modules, which only the dev
    server serves."""
    if not page.evaluate(IS_DEV_SERVER):
        raise unittest.SkipTest("The app's source modules aren't served here; run against the dev server.")


# The opening statements of an async in-page script that runs the loaded workspace: they flatten the whole of it as the
# simulator would, on this thread, leaving `scope`, `inputs`, `libcellml` and the flattened model's `blob`, with
# `useLibraryStore` and `whenLibOpenCORReady` imported. They import the app's source modules (dev server only).
FLATTEN_WORKSPACE_JS = """
  const vueFlowUrl = performance.getEntriesByType('resource').map((entry) => entry.name).find((name) => name.includes('@vue-flow_core.js'))
  const { useVueFlow } = await import(vueFlowUrl)
  const { nodes, edges } = useVueFlow('main-flow-editor')
  const { resolveScope, scopedModelInputs } = await importAppModule('/src/services/simulation/scopedModel.js')
  const { generateFlattenedModel } = await importAppModule('/src/utils/cellml.js')
  const { loadLibCellML } = await importAppModule('/src/utils/cellml/libcellml.js')
  const { useLibraryStore } = await importAppModule('/src/stores/libraryStore.js')
  const { whenLibOpenCORReady } = await importAppModule('/src/services/simulation/libopencorLoader.js')
  const scope = resolveScope(null, nodes.value, edges.value, [])
  // Flattened on this thread, as the app's worker does it; libCellML loads here only on demand.
  const libcellml = await loadLibCellML()
  const inputs = scopedModelInputs(scope, useLibraryStore())
  const blob = generateFlattenedModel(inputs.nodes, inputs.edges, useLibraryStore(), inputs.inspectionModules, inputs.options)
"""


# ---------- opening the app and waiting for it -----------


# The module catalogue and library the app loads by default, served from tests/resources/library_repo instead of the
# network.
LIBRARY_REPO_PATH = os.path.join(RESOURCE_PATH, "library_repo")
LIBRARY_CDN = re.compile(r"^https://cdn\.jsdelivr\.net/gh/physiomelinks/physiome-modules@[^/]+/(.+)$")
LIBRARY_COMMITS = "https://api.github.com/repos/physiomelinks/physiome-modules/commits/**"
CATALOGUE_URL = "https://physiomelinks.github.io/module-registry/catalogue.json"
LIBRARY_CATALOGUE = os.path.join(LIBRARY_REPO_PATH, "catalogue.json")


def serve_library(route):
    """Answers a request for a file of the default module library from the test library repository."""
    path = os.path.join(LIBRARY_REPO_PATH, LIBRARY_CDN.match(route.request.url).group(1))
    if os.path.isfile(path):
        route.fulfill(path=path, headers={"Access-Control-Allow-Origin": "*"})
    else:
        route.fulfill(status=404, headers={"Access-Control-Allow-Origin": "*"})


def serve_catalogue(route):
    """Answers a request for the module catalogue with the test library repository's."""
    route.fulfill(path=LIBRARY_CATALOGUE, headers={"Access-Control-Allow-Origin": "*"})


def use_test_defaults(page_or_context):
    """Gives a page or context the suite's default timeouts, and the test library's catalogue and files in place of
    the module registry's and physiome-modules'."""
    page_or_context.set_default_timeout(DEFAULT_TIMEOUT)
    page_or_context.set_default_navigation_timeout(APP_READY_TIMEOUT)
    page_or_context.route(CATALOGUE_URL, serve_catalogue)
    page_or_context.route(LIBRARY_CDN, serve_library)
    # Without the commit, the app fetches the library at the branch, which the route above serves.
    page_or_context.route(LIBRARY_COMMITS, lambda route: route.fulfill(status=404))


def wait_for_library(page, isolated=False):
    """Waits until the built-in and module libraries have loaded, after which loads and drops go ahead at once. Isolated, it first
    waits for the page to be cross-origin isolated, as the simulator needs: the isolation service worker reloads it."""
    if isolated:
        page.wait_for_function("window.crossOriginIsolated === true", timeout=APP_READY_TIMEOUT)
    expect(page.locator("html[data-library-ready]")).to_be_attached(timeout=APP_READY_TIMEOUT)


def open_app(page, isolated=False):
    """Opens an empty workspace and waits for its libraries. An isolated page is reloaded by the isolation
    service worker as it loads, so its first load isn't waited for."""
    page.goto(BASE_URL, wait_until="commit" if isolated else "load")
    wait_for_library(page, isolated)
    expect(page.locator(".vue-flow__pane").first).to_be_visible()


def isolated_page(browser, **context_options):
    """A page in a new context of a browser, opted in to isolation so it can simulate, with importAppModule for
    in-page scripts (see TRACK_APP_MODULES)."""
    context = browser.new_context(**context_options)
    context.add_init_script(OPT_IN_TO_ISOLATION)
    context.add_init_script(TRACK_APP_MODULES)
    use_test_defaults(context)
    return context.new_page()


def open_chain(page, isolated=False, workspace=None):
    """Opens the chain workspace, or a changed copy of it (from read_workspace), and waits for its nodes and edges."""
    url = workspace_url() if workspace is None else workspace_url_of(workspace)
    page.goto(url, wait_until="commit" if isolated else "load")
    wait_for_library(page, isolated)
    expect(page.locator(".vue-flow__node")).to_have_count(len(CHAIN_NODES), timeout=APP_READY_TIMEOUT)
    expect(page.locator(".vue-flow__edge")).to_have_count(2 if workspace is None else len(workspace["flow"]["edges"]))


# Whether everything the canvases draw has held its place for some frames: a fit, drag or layout is done.
# Counted in frames rather than time, so a busy runner, which draws fewer of them, waits longer.
STILL_JS = """([selector, frames]) => {
    const now = [...document.querySelectorAll(selector)].map((el) => {
        const r = el.getBoundingClientRect()
        return [r.x, r.y, r.width, r.height].map((v) => v.toFixed(1)).join()
    }).join('|')
    const last = window.__stillWatch
    window.__stillWatch = { now, frames: last && last.now === now ? last.frames + 1 : 0 }
    return window.__stillWatch.frames >= frames
}"""
CANVAS_PARTS = ".vue-flow__transformationpane, .vue-flow__node, [data-testid^=bio-], [data-species]"


def wait_until_still(page, selector=CANVAS_PARTS, frames=10):
    """Waits for what the selector picks, the canvases by default, to stop moving for some frames, in place of a fixed
    pause before measuring them."""
    page.evaluate("delete window.__stillWatch")
    page.wait_for_function(STILL_JS, arg=[selector, frames], polling="raf")


def wait_for_viewport(page):
    """Waits for the diagram canvas's pan and zoom to hold still for 25 frames, about 0.4 s: a workspace's first fit
    view can start a while after its nodes are drawn."""
    wait_until_still(page, ".vue-flow__transformationpane", frames=25)


def node(page, name):
    """The canvas node of the instance called name."""
    return page.locator(".vue-flow__node").filter(has=page.get_by_text(name, exact=True))


def ghost_handle(page, node_name, side):
    """The middle free (ghost) handle on one side of the named instance."""
    handles = node(page, node_name).locator(f".vue-flow__handle.handle--ghost.vue-flow__handle-{side}")
    return handles.nth(handles.count() // 2)


def centre(box):
    """The centre of a bounding box."""
    return box["x"] + box["width"] / 2, box["y"] + box["height"] / 2


def undo_with_key(page):
    """Undoes with the keyboard, once the history has recorded the change and enabled the undo button."""
    expect(page.locator("button:has(.pi-undo)")).to_be_enabled()
    page.keyboard.press("ControlOrMeta+z")


def undo_with_button(page):
    """Undoes with the toolbar's button, once it is enabled."""
    button = page.locator("button:has(.pi-undo)").first
    expect(button).to_be_enabled()
    button.click()


# Dispatch a drop of a real CellML File onto the canvas wrapper, the way the OS would.
DROP_CELLML_JS = """
([name, content]) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([content], name, { type: 'application/xml' }));
    document.querySelector('.dnd-flow').dispatchEvent(
        new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true })
    );
}
"""


# ---------- simulating -----------


def open_simulation_tab(page):
    """Opens the context panel on its Simulation tab."""
    page.get_by_test_id("context-panel-toggle").click()
    page.get_by_test_id("context-tab-sim").click()


def open_chain_for_simulation(page, select=(), simulator_ready=False, workspace=None):
    """Opens the chain workspace (or a changed copy, see open_chain) isolated, so it can simulate, with a short
    simulation; selects the named instances, the first by a click and the rest by a Cmd/Ctrl-click, and waits for the
    simulator if asked."""
    open_chain(page, isolated=True, workspace=workspace)
    if simulator_ready:
        page.wait_for_function(SIMULATOR_READY, timeout=APP_READY_TIMEOUT)
    page.evaluate(SHORT_SIMULATION)
    for index, name in enumerate(select):
        node(page, name).click(modifiers=["ControlOrMeta"] if index else None)


def simulate_selection(page):
    """Switches the Simulation tab to the selection, then presses play."""
    page.get_by_role("switch", name="Simulate the whole model, not the selection").uncheck()
    page.get_by_role("button", name=re.compile(r"^Simulate the selection")).click()


def simulate_whole_model(page):
    """Switches the Simulation tab to the whole model, then presses play."""
    page.get_by_role("switch", name="Simulate the whole model, not the selection").check()
    page.get_by_role("button", name="Simulate the whole model").click()


def wait_for_run_done(page):
    """Waits for the latest run to end, and fails with its report unless it finished."""
    page.wait_for_function(RUN_ENDED, timeout=SIMULATION_TIMEOUT)
    status = page.evaluate(f"{RESULTS_STORE}.status")
    assert status == "done", page.evaluate(f"JSON.stringify([{RESULTS_STORE}.report, {RESULTS_STORE}.error])")


def pick_path(page, box_name, path, within=None):
    """Searches for an instance/variable path in a Simulation tab search box and picks it."""
    scope = within or page
    query = path.replace("/", " ")
    scope.get_by_role("combobox", name=box_name).fill(query)
    # The box lists every path as soon as it has focus and only filters 120 ms after typing, so wait for the
    # filtered list: a row picked from the unfiltered one can be replaced under the click.
    page.wait_for_function(
        """(words) => {
            const options = [...document.querySelectorAll('.p-autocomplete-option')]
            return options.length > 0
                && options.every((o) => words.every((w) => (o.getAttribute('aria-label') ?? '').toLowerCase().includes(w)))
        }""",
        arg=query.lower().split(),
    )
    option = page.locator(".path-option").filter(has=page.locator(".path-text", has_text=re.compile(rf"^{re.escape(path)}$")))
    option.first.click()


def plot_variable(page, path, within=None):
    """Plots a variable by its instance/variable path."""
    pick_path(page, "Add a variable to plot", path, within)


# The SN features case of the protocol parity checks (tests/resources/protocols/parity/features.json), whose model the
# SN workspace's is, for a protocol's features on a real model, with a data item measuring what its V_peak_e1 computes:
# V's max in the first experiment's second sub-experiment.
PARITY_PATH = os.path.join(RESOURCE_PATH, "protocols", "parity")
with open(os.path.join(PARITY_PATH, "features.json")) as _features:
    _spec = json.load(_features)
FEATURES_CASE = _spec["cases"][0]
FEATURES_SETTINGS = (
    f"{store_js('simulationSettings')}"
    f".setSimulationSettings({{ pointInterval: {FEATURES_CASE['pointInterval']}, timeStep: {FEATURES_CASE['maximumStep']},"
    f" relativeTolerance: {_spec['solver']['tolerance']}, maxSteps: 50000 }})"
)
FEATURES_OBS_DATA = {
    **FEATURES_CASE["obs_data"],
    "data_items": [
        {"data_item_name": "V_peak_obs", "operands": ["soma_SN/V"], "unit": "milliV", "operation": "max", "data_type": "constant",
         "plot_type": "horizontal", "value": -60, "std": 1, "weight": 1, "experiment_idx": 0, "subexperiment_idx": 1},
    ],
}
ADD_FEATURES_PROTOCOL = (
    "(() => { const payload = new TextEncoder().encode(" + json.dumps(json.dumps(FEATURES_OBS_DATA)) + ").buffer;"
    f" {store_js('omex')}"
    ".setArchive({ extras: [{ location: 'SN_simple_obs_data.json', format: 'application/json', payload }] }) })()"
)


# ---------- CellDL diagrams -----------

DIAGRAM_SVG = ".celldl-pane .celldl-host #svg-container > svg"
# The library group imported and new diagrams go in, User_Modules.celldl.
CELLDL_GROUP = "User Modules (CellDL)"
# The enzyme cycle S + E <=> C -> P + E: its reaction r1 (ID-00000006) has kappa 10. bg2cellml declares Faraday's
# constant F, which no equation uses.
ENZYME = os.path.join(RESOURCE_PATH, "celldl", "enzyme.celldl")
ENZYME_MODULE = "enzyme"
REACTION_R1 = "ID-00000006"
# Its reaction r2, and its product P's store and 0-junction.
REACTION_R2 = "ID-00000011"
PRODUCT, PRODUCT_JUNCTION = "ID-00000014", "ID-00000013"
# A + 2 B + ATP <=> C and C + ATP <=> D, drawn in the editor's Reactions panel: composite reaction nodes bonded
# straight to stores, a bondCount of 2, and a copy of the ATP chemostat beside each reaction.
REACTIONS_PANEL = os.path.join(RESOURCE_PATH, "celldl", "reactions_panel.celldl")
REACTIONS_MODULE = "reactions_panel"


def import_diagram(page, files):
    """Imports CellDL diagrams from the Import menu: paths, or Playwright file payloads."""
    page.locator(".file-io-buttons .p-splitbutton").first.locator(".p-splitbutton-dropdown").click()
    page.get_by_role("menuitem", name="CellDL Diagram").click()
    dialog = page.locator(".p-dialog").filter(has_text="Import CellDL Diagram")
    dialog.locator("input[type=file]").set_input_files(files)
    dialog.get_by_role("button", name="Import", exact=True).click()


def place_from_group(page, group, name, x=700, y=450):
    """Drags a library module, from its group, onto the canvas, where it is the only instance of that name."""
    page.locator(".mlc__group-header").filter(has_text=re.compile(rf"^\s*{re.escape(group)}\s*\d+\s*$", re.IGNORECASE)).first.click()
    card = page.locator(".mlc__card--draggable").filter(has_text=name).first
    card.drag_to(page.locator(".vue-flow__pane").first, target_position={"x": x, "y": y})
    expect(page.locator(".vue-flow__node").filter(has_text=name)).to_have_count(1)


def open_editor(page, name):
    """Opens the editor of the first instance whose name has name in it."""
    page.locator(".vue-flow__node").filter(has_text=name).first.dblclick()
    dialog = page.locator(".module-editor-dialog")
    dialog.wait_for()
    return dialog


def wait_for_diagram(page):
    """Waits for the CellDL tab to show its diagram's elements."""
    page.locator(f"{DIAGRAM_SVG} #celldl-diagram-layer > g.celldl-Component").first.wait_for(timeout=DIAGRAM_TIMEOUT)
    expect(page.locator(".celldl-pane-pending")).to_have_count(0, timeout=DIAGRAM_TIMEOUT)


def element_row(dialog, element_id):
    """A diagram element's row in the CellDL Parameters tab."""
    return dialog.locator(f'.celldl-parameters tr.element-row--main[data-element-id="{element_id}"]')


def set_element_field(dialog, element_id, label, value):
    """Sets an element's species or location from the CellDL Parameters tab."""
    field = element_row(dialog, element_id).get_by_label(re.compile(rf"^{label} of"))
    field.fill(value)
    field.press("Enter")


# ---------- the physiological view -----------

BIO = ".bio-flow"
BIO_NODE = f"{BIO} .vue-flow__node"
LIBRARY_CARD = ".mlc__card--draggable"
# The view's nodes that are diagram instances: not a piece with no module on it, a process zone or a grip.
PLACED = f'{BIO_NODE}:not([data-id^="pc:"]):not([data-id^="grip:"])'

# Drag a library card onto the screen point the way the browser would: dragstart on the card, then dragover and
# drop on whatever is under the point, sharing one DataTransfer so the drop sees what the card put in it.
DRAG_OVER_AND_DROP_JS = """
([x, y, transfer]) => {
    const target = document.elementFromPoint(x, y);
    for (const type of ['dragover', 'drop']) {
        target.dispatchEvent(new DragEvent(type, {
            dataTransfer: transfer, clientX: x, clientY: y, bubbles: true, cancelable: true,
        }));
    }
}
"""


def piece(page, path):
    """The node drawing a site of the pieces, by its path ('cell', 'apical-fluid', 'plasma-membrane.apical', ...):
    empty, or holding a module, as one the build palette places holds a new one."""
    return page.locator(f'{BIO_NODE}:has([data-site="pieces/{path}"])').first


def show_physiology(page):
    """Switches to the physiological view."""
    page.locator("[data-testid=view-mode]").get_by_text("Physiology").click()
    expect(page.locator(f"{BIO} .vue-flow__pane")).to_be_visible()


def placed_ids(page):
    """The ids of the modules drawn in the physiological view."""
    return page.locator(PLACED).evaluate_all("(els) => els.map((el) => el.dataset.id)")


# The ids of the placed modules not in `before`, once they are some and have stayed the same for 20 frames.
ADDED_AND_STILL_JS = """([selector, before]) => {
    const now = [...document.querySelectorAll(selector)].map((el) => el.dataset.id).filter((id) => !before.includes(id))
    const key = now.join()
    const last = window.__addedWatch
    window.__addedWatch = { key, frames: key && last && last.key === key ? last.frames + 1 : 0 }
    return window.__addedWatch.frames >= 20 && now
}"""


def added_modules(page, before):
    """The new, empty modules a template has just come with, one on each compartment, membrane and tube of it: those
    not in before, once they stop coming."""
    page.evaluate("delete window.__addedWatch")
    return page.wait_for_function(ADDED_AND_STILL_JS, arg=[PLACED, list(before)], polling="raf").json_value()


def wait_for_new_module(page, before):
    """Waits for a module not in before to be drawn in the physiological view: a drop on a compartment, membrane or tube
    replaces its module, so the count alone may not change. Gives its id."""
    return page.wait_for_function(
        """([selector, before]) => [...document.querySelectorAll(selector)].map((el) => el.dataset.id)
            .find((id) => !before.includes(id))""",
        arg=[PLACED, list(before)],
        timeout=10000,
    ).json_value()


def add_template(page, name, at=(450, 200)):
    """Place a template from the physiological view's menu, each compartment, membrane and tube of it with the new,
    empty module it comes with. Gives their ids."""
    before = set(placed_ids(page))
    page.mouse.click(*at, button="right")
    menu = page.locator(".p-contextmenu")
    menu.get_by_text("Add Template", exact=True).hover()
    menu.get_by_text(name, exact=True).click()
    expect(menu).to_be_hidden()
    return added_modules(page, before)


def inside_of(page, path, margin=40):
    """A screen point on a cell's or compartment's own inside, clear of what is drawn in it (its process zones, the
    compartments in it), of its name and of its edges: where a drop goes to its inside."""
    node_id = piece(page, path).get_attribute("data-id")
    point = page.evaluate(
        """([id, margin]) => {
            const node = document.querySelector(`.bio-flow .vue-flow__node[data-id="${id}"]`)
            const { left, top, width, height } = node.getBoundingClientRect()
            for (let y = top + margin; y < top + height - margin; y += 10)
                for (let x = left + margin; x < left + width - margin; x += 10) {
                    const el = document.elementFromPoint(x, y)
                    if (el?.closest('.vue-flow__node') === node && !el.closest('[data-testid=bio-piece-name]')) return [x, y]
                }
            return null
        }""",
        [node_id, margin],
    )
    assert point, f"No clear point inside {path}"
    return tuple(point)


def drop_named(page, name, point):
    """Drag the named library module onto a screen point of the physiological view."""
    card = page.locator(LIBRARY_CARD).filter(has_text=f"{name}:default").first
    if not card.is_visible():
        page.locator(".mlc__group-header").filter(has_text=re.compile(re.escape(name), re.IGNORECASE)).first.click()
    expect(card).to_be_visible()
    transfer = page.evaluate_handle("() => new DataTransfer()")
    card.dispatch_event("dragstart", {"dataTransfer": transfer})
    page.evaluate(DRAG_OVER_AND_DROP_JS, [point[0], point[1], transfer])
    card.dispatch_event("dragend", {"dataTransfer": transfer})


def drop_placed(page, name, point):
    """Drop the named library module on a screen point and wait for it to be placed. Gives its id."""
    before = set(placed_ids(page))
    drop_named(page, name, point)
    return wait_for_new_module(page, before)


def place_module(page, name, x=700, y=450):
    """Drags the named library module onto the empty diagram canvas."""
    card = page.locator(LIBRARY_CARD).filter(has_text=name).first
    if not card.is_visible():
        page.locator(".mlc__group-header").filter(has_text=re.compile(re.escape(name), re.IGNORECASE)).first.click()
    card.drag_to(page.locator(".vue-flow__pane").first, target_position={"x": x, "y": y})
    expect(page.locator(".vue-flow__node")).to_have_count(1)


# ---------- the toy model's annotations -----------

TOY = os.path.join(RESOURCE_PATH, "annotations", "toy")
POOL_FILES = ["pool.cellml", "toy-units.cellml"]
TOY_MATHS = ["pool.cellml", "porter.cellml", "toy-units.cellml"]


def toy(name):
    """A file of the toy model."""
    return os.path.join(TOY, name)


# The main canvas's nodes and edges, by instance name, whichever view is shown.
READ_FLOW = """() => {
    let c = [...document.querySelectorAll('.vue-flow')].find((el) => !el.closest('.bio-flow')).__vueParentComponent
    while (c && !c.exposed?.edges) c = c.parent
    const { nodes, edges } = c.exposed
    const name = (id) => nodes.value.find((n) => n.id === id)?.data.name
    return {
        nodes: nodes.value.map((n) => ({
            id: n.id,
            name: n.data.name,
            site: n.data.bioView?.site ?? null,
            held: !!n.data.annotationOverlay?.heldConstant,
        })),
        edges: edges.value.map((e) => ({
            source: name(e.source),
            target: name(e.target),
            couplings: (e.data?.couplings ?? []).map((c) => ({
                source: c.sourcePort.variables?.[0],
                target: c.targetPort.variables?.[0],
                annotated: !!(c.sourcePort.annotation && c.targetPort.annotation),
            })),
        })),
    }
}"""


def read_flow(page):
    """The main canvas's nodes and edges, by instance name (see READ_FLOW)."""
    return page.evaluate(READ_FLOW)


# The toy instance each epithelial-cell site holds once place_toys has dropped them.
TOY_SITES = {
    "apical-fluid": "outside",
    "basolateral-fluid": "vessel",
    "plasma-membrane.apical": "porter_in",
    "plasma-membrane.basolateral": "porter_out",
}


def toy_names(flow):
    """Node name -> the toy instance its site makes it."""
    return {n["name"]: TOY_SITES.get((n["site"] or "").split("/", 1)[-1]) for n in flow["nodes"]}


OLS_ROUTE = "https://www.ebi.ac.uk/ols4/api/**"
UNIPROT_ROUTE = "https://rest.uniprot.org/**"
# The ChEBI terms the mocked OLS knows.
OLS_TERMS = [
    {"iri": "http://purl.obolibrary.org/obo/CHEBI_26708", "obo_id": "CHEBI:26708", "label": "sodium atom",
     "synonym": ["Na"], "is_obsolete": False},
    {"iri": "http://purl.obolibrary.org/obo/CHEBI_29101", "obo_id": "CHEBI:29101", "label": "sodium(1+)",
     "synonym": ["Na+"], "is_obsolete": False},
    {"iri": "http://purl.obolibrary.org/obo/GO_0001750", "obo_id": "GO:0001750", "label": "photoreceptor outer segment",
     "synonym": [], "is_obsolete": False, "annotation": {"has_obo_namespace": ["cellular_component"]}},
    {"iri": "http://purl.obolibrary.org/obo/GO_0001917", "obo_id": "GO:0001917", "label": "photoreceptor inner segment",
     "synonym": [], "is_obsolete": False, "annotation": {"has_obo_namespace": ["cellular_component"]}},
]


def mock_ontology_services(target, requests):
    """Answer OLS from OLS_TERMS and fail UniProt on a page or context, recording each OLS URL in requests."""

    def answer_ols(route):
        url = route.request.url
        requests.append(url)
        if "/select?" in url:
            query = parse_qs(urlparse(url).query).get("q", [""])[0].lower()
            docs = [t for t in OLS_TERMS if any(query in v.lower() for v in [t["label"], *t["synonym"]])]
            route.fulfill(json={"response": {"numFound": len(docs), "docs": docs}})
            return
        term = next((t for t in OLS_TERMS if t["iri"].rsplit("/", 1)[1] in url), None)
        if term:
            route.fulfill(json=term)
        else:
            route.fulfill(status=404, json={})

    target.route(OLS_ROUTE, answer_ols)
    target.route(UNIPROT_ROUTE, lambda route: route.fulfill(status=503, body=""))


def open_menu(page, index, label):
    """Open the toolbar's index-th split button menu (0 Import, 1 Export) and pick an item."""
    page.locator(".file-io-buttons .p-splitbutton").nth(index).locator(".p-splitbutton-dropdown").click()
    item = page.get_by_role("menuitem", name=label, exact=True)
    # The menu fills once the app has mounted.
    expect(item).to_be_enabled(timeout=APP_READY_TIMEOUT)
    item.click()


def import_files(page, label, *file_groups):
    """Import through the named Import item, one file group per field of its dialog."""
    open_menu(page, 0, label)
    dialog = page.locator(".p-dialog").filter(has=page.locator("input[type=file]"))
    expect(dialog).to_be_visible()
    for index, files in enumerate(file_groups):
        dialog.locator("input[type=file]").nth(index).set_input_files(files)
    confirm = dialog.locator(".p-dialog-footer button").filter(has_text=re.compile(r"^Import$"))
    expect(confirm).to_be_enabled()
    confirm.click()
    expect(dialog).to_be_hidden(timeout=30000)


def open_toys_on_template(page, template, maths=TOY_MATHS, sidecars=()):
    """Opens the app, imports toy maths and side-cars, and places a template from the physiological view's menu,
    zoomed out for room."""
    open_app(page)
    import_files(page, "CellML File", [toy(name) for name in maths])
    if sidecars:
        import_files(page, "Module Annotations", [toy(name) for name in sidecars])
    show_physiology(page)
    add_template(page, template)
    page.keyboard.press("Escape")
    expect(page.locator(".p-contextmenu")).to_be_hidden()
    page.locator(f"{BIO} .vue-flow__controls-zoomout").click()


def place_toys(page):
    """Drop the pools in an epithelial cell's apical and basolateral fluids, and the porters on its apical and
    basolateral facets."""
    cell = piece(page, "cell").bounding_box()
    lumen = piece(page, "apical-fluid").bounding_box()
    interstitium = piece(page, "basolateral-fluid").bounding_box()
    drops = [
        ("pool", (lumen["x"] + 20, lumen["y"] + lumen["height"] / 3)),
        ("pool", (interstitium["x"] + 20, interstitium["y"] + interstitium["height"] * 2 / 3)),
        ("porter", (cell["x"] + cell["width"] / 2, cell["y"])),
        ("porter", (cell["x"] + cell["width"] / 2, cell["y"] + cell["height"])),
    ]
    for module, point in drops:
        drop_placed(page, module, point)


def open_toy_editor(page, toy_name, tab=None):
    """Open the editor of the instance standing for a toy instance from the physiological view, on a tab if given."""
    flow = read_flow(page)
    names = toy_names(flow)
    node_id = next(n["id"] for n in flow["nodes"] if names[n["name"]] == toy_name)
    page.locator(f'{BIO_NODE}[data-id="{node_id}"]').dispatch_event("dblclick")
    editor = page.locator(".module-editor-dialog")
    expect(editor.get_by_role("tab", name=re.compile(r"Ports \(")).first).to_be_visible(timeout=30000)
    if tab:
        editor.get_by_role("tab", name=re.compile(rf"{tab} \(")).click()
    return editor


def save_editor(page, editor, removes_couplings=False):
    """Saves an instance editor, confirming the couplings the save removes if it does."""
    editor.get_by_role("button", name="Save", exact=True).click()
    if removes_couplings:
        confirm = page.locator(".p-confirmdialog").filter(has_text="Remove Couplings?")
        expect(confirm).to_be_visible()
        confirm.get_by_role("button", name="Save", exact=True).click()
        # The editor closes at once; the confirm still fades out over the view.
        expect(confirm).to_be_hidden()
    expect(editor).to_be_hidden(timeout=30000)


def import_sidecar(page, toy_name, sidecar):
    """Import a module's side-car through one of its instances' Annotations tab, and save it."""
    editor = open_toy_editor(page, toy_name, "Annotations")
    editor.locator("[data-test=import-file]").set_input_files(toy(sidecar))
    confirm = page.locator(".p-confirmdialog").filter(has_text="Import annotations")
    expect(confirm).to_be_visible()
    confirm.get_by_role("button", name="Import", exact=True).click()
    expect(editor.get_by_role("tab", name=re.compile(r"Annotations \("))).not_to_have_text(re.compile(r"\(0/"))
    save_editor(page, editor)
