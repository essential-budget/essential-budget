"""Complete execution is required for an opt-in native fixture to succeed."""
import unittest


class NativeTestResult(unittest.TextTestResult):
    expected_count = 0

    def counts(self):
        return {"expected": self.expected_count, "run": self.testsRun,
                "failures": len(self.failures), "errors": len(self.errors),
                "skipped": len(self.skipped), "expectedFailures": len(self.expectedFailures),
                "unexpectedSuccesses": len(self.unexpectedSuccesses)}

    def wasSuccessful(self):
        return (type(self.expected_count) is int and type(self.testsRun) is int and
                self.expected_count > 0 and self.testsRun == self.expected_count and
                super().wasSuccessful() and not self.skipped and not self.expectedFailures)


class NativeTestRunner(unittest.TextTestRunner):
    resultclass = NativeTestResult

    def run(self, test):
        # TestSuite consumes its entries during execution; capture admission first.
        self.expected_count = test.countTestCases()
        return super().run(test)

    def _makeResult(self):
        result = super()._makeResult()
        if type(result) is not NativeTestResult:
            raise TypeError("Native fixtures require complete result accounting")
        result.expected_count = self.expected_count
        return result
