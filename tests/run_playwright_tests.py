import os
import subprocess
import sys
import unittest

from concurrent.futures import ThreadPoolExecutor, as_completed


here = os.path.abspath(os.path.dirname(__file__))
playwright_tests = os.path.join(here, "playwright")


# Classes whose tests share one page, opened in setUpClass, and so run as a whole, in one process: each of their tests
# runs an in-page script on the simulator, which the class's page loads once rather than once per test.
WHOLE_CLASSES = {
    "test_protocol_parity.TestProtocolParity",
    "test_protocol_segments.TestProtocolSegments",
    "test_simulator.TestSimulator",
}


def test_ids(suite):
    """The ids to run one process each for: a test's, or for a test of one of WHOLE_CLASSES, its class's, once."""
    seen = set()
    for item in suite:
        if isinstance(item, unittest.TestSuite):
            yield from test_ids(item)
            continue
        whole = item.id().rsplit(".", 1)[0]
        if whole not in WHOLE_CLASSES:
            yield item.id()
        elif whole not in seen:
            seen.add(whole)
            yield whole


# How long, in seconds, one process may run before it is stopped and reported as failed, so a hung test can't hold
# up its worker for good. Generous: a whole class runs in one process.
TEST_TIMEOUT = int(os.environ.get("PLAYWRIGHT_TEST_TIMEOUT", 600))


def text_of(output):
    """A process's output as text: what a timeout caught can be bytes, or nothing."""
    return output.decode(errors="replace") if isinstance(output, bytes) else output or ""


def run(test_id):
    try:
        # Unbuffered, so a process stopped by the timeout leaves what it had printed.
        proc = subprocess.run([sys.executable, "-u", "-m", "unittest", test_id],
                              cwd=playwright_tests, capture_output=True, text=True, timeout=TEST_TIMEOUT)
    except subprocess.TimeoutExpired as timeout:
        output = text_of(timeout.stdout) + text_of(timeout.stderr)
        return test_id, 1, f"{output}\nStopped after {TEST_TIMEOUT} s, with the output so far above."
    return test_id, proc.returncode, proc.stdout + proc.stderr


def warm_up():
    """Loads the app once, through to its libraries, before the tests start.

    The dev server compiles each module the first time it is asked for; warmed up, the tests that start together
    don't all wait on that at once.
    """
    sys.path.insert(0, playwright_tests)
    from playwright.sync_api import sync_playwright
    from config import BASE_URL
    from fixtures import use_test_defaults, wait_for_library

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        page = browser.new_page()
        use_test_defaults(page)
        page.set_default_navigation_timeout(180000)
        page.goto(BASE_URL)
        try:
            wait_for_library(page)
        except Exception as error:
            # The tests report what is wrong with the app in more detail than this.
            print(f"The app didn't finish loading while warming up: {error}", flush=True)
        browser.close()


if __name__ == "__main__":
    warm_up()
    ids = list(test_ids(unittest.TestLoader().discover(playwright_tests)))
    workers = int(os.environ.get("PLAYWRIGHT_WORKERS", max(1, (os.cpu_count() or 2) // 2)))
    failed = []
    with ThreadPoolExecutor(workers) as pool:
        for fut in as_completed(pool.submit(run, i) for i in ids):
            test_id, code, output = fut.result()
            print(("ok    " if code == 0 else "FAIL  ") + test_id, flush=True)
            if code != 0:
                failed.append((test_id, output))
    for test_id, output in failed:
        print(f"\n===== {test_id} =====\n{output}")
    sys.exit(1 if failed else 0)
