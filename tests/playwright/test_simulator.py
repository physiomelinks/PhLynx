import json
import math
import unittest

from playwright.sync_api import expect, sync_playwright

try:
    from .config import BASE_URL, HEADLESS_MODE
    from .fixtures import (
        APP_READY_TIMEOUT, CHAIN_NODES, IS_DEV_SERVER, OPT_IN_TO_ISOLATION, SIMULATOR_STATUS, TRACK_APP_MODULES,
        evaluate_within_a_minute, use_default_timeouts, workspace_url,
    )
except ImportError:
    from config import BASE_URL, HEADLESS_MODE
    from fixtures import (
        APP_READY_TIMEOUT, CHAIN_NODES, IS_DEV_SERVER, OPT_IN_TO_ISOLATION, SIMULATOR_STATUS, TRACK_APP_MODULES,
        evaluate_within_a_minute, use_default_timeouts, workspace_url,
    )


SIMULATOR_STATE = "({ ...document.querySelector('#app').__vue_app__._context.provides.$libopencor })"

# A decay model, dx/dt = -k x, solved by the app's simulator, in its worker. It imports source modules, so it needs the
# dev server (as CI uses).
SOLVE_DECAY = """async () => {
  const loader = await importAppModule('/src/services/simulation/libopencorLoader.js')
  const cellml = `<?xml version="1.0" encoding="UTF-8"?>
<model xmlns="http://www.cellml.org/cellml/2.0#" name="decay">
  <units name="per_second"><unit units="second" exponent="-1"/></units>
  <component name="decay">
    <variable name="t" units="second"/>
    <variable name="x" units="dimensionless" initial_value="1"/>
    <variable name="k" units="per_second" initial_value="0.5"/>
    <math xmlns="http://www.w3.org/1998/Math/MathML">
      <apply><eq/><apply><diff/><bvar><ci>t</ci></bvar><ci>x</ci></apply><apply><times/><apply><minus/><ci>k</ci></apply><ci>x</ci></apply></apply>
    </math>
  </component>
</model>`
  const simulator = await loader.whenLibOpenCORReady()
  const settings = { initialPoint: 0, startingPoint: 0, endingPoint: 4, pointInterval: 0.1 }
  const result = await simulator.startSimulation({ cellml, settings }).promise
  return { points: result.voi.values.length, tEnd: result.voi.values.at(-1), xEnd: result.variables.get('decay/x').values.at(-1) }
}"""


# Runs the loaded workspace through the scoped build, the engine and the variable mapping, through the app's
# source modules (dev server only).
MAP_WORKSPACE_RESULTS = """async () => {
  const vueFlowUrl = performance.getEntriesByType('resource').map((entry) => entry.name).find((name) => name.includes('@vue-flow_core.js'))
  const { useVueFlow } = await import(vueFlowUrl)
  const { nodes, edges } = useVueFlow('main-flow-editor')
  const { resolveScope, scopedModelInputs } = await importAppModule('/src/services/simulation/scopedModel.js')
  const { buildVariableMapping } = await importAppModule('/src/services/simulation/variableMapping.js')
  const { variableKey } = await importAppModule('/src/utils/variableKeys.js')
  const { whenLibOpenCORReady } = await importAppModule('/src/services/simulation/libopencorLoader.js')
  const { generateFlattenedModel } = await importAppModule('/src/utils/cellml.js')
  const { loadLibCellML } = await importAppModule('/src/utils/cellml/libcellml.js')
  const { useLibraryStore } = await importAppModule('/src/stores/libraryStore.js')
  const scope = resolveScope(null, nodes.value, edges.value, [])
  // Flattened on this thread, as the app's worker does it; libCellML loads here only on demand.
  const libcellml = await loadLibCellML()
  const inputs = scopedModelInputs(scope, useLibraryStore())
  const cellml = await generateFlattenedModel(inputs.nodes, inputs.edges, useLibraryStore(), inputs.inspectionModules, inputs.options).text()
  const settings = { initialPoint: 0, startingPoint: 0, endingPoint: 1, pointInterval: 0.1 }
  const results = await (await whenLibOpenCORReady()).startSimulation({ cellml, settings }).promise
  const mapping = buildVariableMapping({ libcellml, cellml, nodes: scope.nodes, results })
  const relay = scope.nodes.find((node) => node.data.name === 'relay')
  return {
    rows: scope.nodes.reduce((total, node) => total + node.data.variables.length, 0),
    mapped: mapping.size,
    underAnotherName: [...mapping].filter(([key, name]) => {
      const [nodeId, variableName] = key.split('::')
      return name !== scope.nodes.find((node) => node.id === nodeId).data.name + '/' + variableName
    }).length,
    relayInput: mapping.get(variableKey(relay.id, 'u_in')),
    relayTime: mapping.get(variableKey(relay.id, 't')),
  }
}"""

# Runs the loaded workspace twice with the settings in place of __SETTINGS__: in the app, and as web OpenCOR would,
# from the OMEX the export writes, with libOpenCOR reading the archive's own SED-ML. Dev server only.
COMPARE_WITH_EXPORT = """async () => {
  const vueFlowUrl = performance.getEntriesByType('resource').map((entry) => entry.name).find((name) => name.includes('@vue-flow_core.js'))
  const { useVueFlow } = await import(vueFlowUrl)
  const { nodes, edges } = useVueFlow('main-flow-editor')
  const { resolveScope, scopedModelInputs } = await importAppModule('/src/services/simulation/scopedModel.js')
  const { generateOmexArchive } = await importAppModule('/src/services/export/omex.js')
  const { whenLibOpenCORReady } = await importAppModule('/src/services/simulation/libopencorLoader.js')
  const { useLibraryStore } = await importAppModule('/src/stores/libraryStore.js')
  const settings = __SETTINGS__
  const scope = resolveScope(null, nodes.value, edges.value, [])
  // Flattened on this thread, as the app's worker does it; libCellML loads here only on demand.
  const { generateFlattenedModel } = await importAppModule('/src/utils/cellml.js')
  const { loadLibCellML } = await importAppModule('/src/utils/cellml/libcellml.js')
  await loadLibCellML()
  const inputs = scopedModelInputs(scope, useLibraryStore())
  const blob = generateFlattenedModel(inputs.nodes, inputs.edges, useLibraryStore(), inputs.inspectionModules, inputs.options)
  const inApp = await (await whenLibOpenCORReady()).startSimulation({ cellml: await blob.text(), settings }).promise

  const omex = await generateOmexArchive({ blob }, '{}', { simulationSettings: settings, plotConfig: {}, parameterScanConfig: {} },
    { extractedData: { voi: null, mappedParameters: {} }, modified: false, cellmlFileName: 'model.cellml' })
  const base = '/libopencor/' + document.querySelector('#app').__vue_app__._context.provides.$libopencor.versionString + '/'
  const loc = await (await import(base + 'libopencor.js')).default({ locateFile: (file) => base + file })
  const file = new loc.File('export.omex')
  file.setContents(new Uint8Array(await omex.arrayBuffer()))
  const document_ = new loc.SedDocument(file)
  const instance = document_.instantiate()
  instance.run()
  const task = instance.task(0)
  let largestDifference = 0
  let compared = 0
  for (let i = 0; i < task.stateCount; i++) {
    const exported = task.state(i)
    const own = inApp.variables.get(task.stateName(i)).values
    for (let j = 0; j < exported.length; j++) largestDifference = Math.max(largestDifference, Math.abs(exported[j] - own[j]))
    compared++
  }
  const finalValues = Array.from({ length: task.stateCount }, (_, i) => task.state(i).at(-1))
  return { points: [task.voi.length, inApp.voi.values.length], states: compared, largestDifference, finalValues }
}"""


class TestSimulator(unittest.TestCase):

    def test_simulator_loads_in_the_background(self):
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=HEADLESS_MODE)

            context = browser.new_context()
            context.add_init_script(OPT_IN_TO_ISOLATION)
            context.add_init_script(TRACK_APP_MODULES)
            page = context.new_page()
            page.goto(BASE_URL, wait_until="commit")

            # ---------- START -----------
            page.wait_for_function(
                f"['ready', 'error', 'unavailable'].includes({SIMULATOR_STATUS})",
                timeout=APP_READY_TIMEOUT + 90000,
            )
            state = page.evaluate(SIMULATOR_STATE)
            self.assertEqual(state["status"], "ready", state["reason"])
            self.assertRegex(state["versionString"], r"^\d+\.\d+\.\d+$")
            self.assertTrue(page.evaluate("crossOriginIsolated"))
            # ----------- END ------------

            context.close()
            browser.close()

    def test_simulator_solves_a_model(self):
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=HEADLESS_MODE)

            context = browser.new_context()
            context.add_init_script(OPT_IN_TO_ISOLATION)
            context.add_init_script(TRACK_APP_MODULES)
            page = context.new_page()
            page.goto(BASE_URL, wait_until="commit")

            # ---------- START -----------
            page.wait_for_function("window.crossOriginIsolated === true", timeout=APP_READY_TIMEOUT)
            if not page.evaluate(IS_DEV_SERVER):
                self.skipTest("The app's source modules aren't served here; run against the dev server.")
            result = evaluate_within_a_minute(page, SOLVE_DECAY)
            self.assertEqual(result["points"], 41)
            self.assertAlmostEqual(result["tEnd"], 4)
            self.assertAlmostEqual(result["xEnd"], math.exp(-2), places=5)
            # ----------- END ------------

            context.close()
            browser.close()

    def test_results_map_back_to_every_instance_variable(self):
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=HEADLESS_MODE)

            context = browser.new_context()
            context.add_init_script(OPT_IN_TO_ISOLATION)
            context.add_init_script(TRACK_APP_MODULES)
            use_default_timeouts(context)
            page = context.new_page()
            page.goto(workspace_url(), wait_until="commit")

            # ---------- START -----------
            page.wait_for_function("window.crossOriginIsolated === true", timeout=APP_READY_TIMEOUT)
            if not page.evaluate(IS_DEV_SERVER):
                self.skipTest("The app's source modules aren't served here; run against the dev server.")
            expect(page.locator(".vue-flow__node")).to_have_count(len(CHAIN_NODES), timeout=APP_READY_TIMEOUT)
            result = evaluate_within_a_minute(page, MAP_WORKSPACE_RESULTS)
            self.assertEqual(result["mapped"], result["rows"])
            self.assertGreater(result["underAnotherName"], 0)
            # relay's input is source's x, which the flattened model keeps under source's name.
            self.assertEqual(result["relayInput"], "source/x")
            # The environment's variable is named after the first ODE's variable of integration.
            self.assertRegex(result["relayTime"], r"^phlynx_environment/[^/]+$")
            # ----------- END ------------

            context.close()
            browser.close()

    def test_results_match_a_run_of_the_exported_omex(self):
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=HEADLESS_MODE)

            context = browser.new_context()
            context.add_init_script(OPT_IN_TO_ISOLATION)
            context.add_init_script(TRACK_APP_MODULES)
            use_default_timeouts(context)
            page = context.new_page()
            page.goto(workspace_url(), wait_until="commit")

            # ---------- START -----------
            page.wait_for_function("window.crossOriginIsolated === true", timeout=APP_READY_TIMEOUT)
            if not page.evaluate(IS_DEV_SERVER):
                self.skipTest("The app's source modules aren't served here; run against the dev server.")
            expect(page.locator(".vue-flow__node")).to_have_count(len(CHAIN_NODES), timeout=APP_READY_TIMEOUT)
            page.wait_for_function(f"{SIMULATOR_STATUS} === 'ready'", timeout=APP_READY_TIMEOUT)
            time_course = {"initialPoint": 0, "startingPoint": 0, "endingPoint": 1, "pointInterval": 0.01}
            final_values = []
            for solver in (
                {},
                {"solver": "CVODE", "relativeTolerance": 1e-9, "maxSteps": 5000, "timeStep": 0.001},
                {"solver": "RungeKutta4", "timeStep": 0.001},
            ):
                with self.subTest(**solver):
                    settings = json.dumps({**time_course, **solver})
                    result = evaluate_within_a_minute(page, COMPARE_WITH_EXPORT.replace("__SETTINGS__", settings))
                    self.assertEqual(result["points"][0], result["points"][1])
                    self.assertGreater(result["states"], 0)
                    self.assertEqual(result["largestDifference"], 0)
                    final_values.append(result["finalValues"])
            # Each solver setting reached both runs: they don't all give the same results.
            self.assertNotEqual(final_values[1], final_values[0])
            # And each solved the chain: at t = 1, source/x = e^-2, relay/y = e^-1 - e^-2 and sink/z = e^-1 - relay/y.
            relay = math.exp(-1) - math.exp(-2)
            for values in final_values:
                for value, expected in zip(sorted(values), sorted([math.exp(-2), relay, math.exp(-1) - relay])):
                    self.assertAlmostEqual(value, expected, places=5)
            # ----------- END ------------

            context.close()
            browser.close()

    def test_simulator_is_unavailable_without_isolation(self):
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=HEADLESS_MODE)

            context = browser.new_context()
            page = context.new_page()
            requests = []
            page.on("request", lambda request: "/libopencor/" in request.url and requests.append(request.url))
            page.goto(BASE_URL)

            # ---------- START -----------
            page.wait_for_function(f"{SIMULATOR_STATUS} === 'unavailable'", timeout=APP_READY_TIMEOUT)
            self.assertEqual(requests, [])
            # ----------- END ------------

            context.close()
            browser.close()


if __name__ == '__main__':
    unittest.main()
