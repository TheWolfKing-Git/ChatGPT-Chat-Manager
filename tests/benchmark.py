"""Compare scheduling modes against identical mocked one-second responses."""
from browser_test import BrowserTests

BrowserTests.setUpClass()
try:
    baseline = None
    for workers, spacing in [('1', '1100'), ('4', '250'), ('8', '100')]:
        case = BrowserTests()
        case.setUp()
        try:
            case.open(12)
            case.speed(workers, spacing)
            case.page.evaluate('config.delay = 1000')
            case.page.locator('#all').click()
            case.page.locator('#archive').click()
            case.idle()
            calls = case.mutations()
            seconds = (max(row['done'] for row in calls) - min(row['at'] for row in calls)) / 1000
            baseline = baseline or seconds
            maximum = case.page.evaluate('maxActive')
            print(f'{workers} worker(s), {spacing} ms spacing: {seconds:.2f}s, {maximum} maximum in flight, {baseline / seconds:.2f}x baseline')
        finally:
            case.tearDown()
finally:
    BrowserTests.tearDownClass()
