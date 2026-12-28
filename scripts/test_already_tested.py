"""Black-box tests against a stand-in for GitHub."""
import copy
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import os
from pathlib import Path
import subprocess
import tempfile
import threading
import unittest
import urllib.parse

SCRIPT = Path(__file__).resolve().with_name("already-tested.py")
RUNS = "actions/workflows/ci.yml/runs"


def run(number, commit, event, **more):
    return {"id": number, "run_number": number, "head_branch": "main" if event == "push" else "fix", "head_sha": commit, "event": event, "path": ".github/workflows/ci.yml", "conclusion": "success",
            "html_url": f"https://example.com/{number}", "repository": {"id": 1}, "head_repository": {"id": 1}, **more}


def job(name, conclusion="success"):
    return {"name": name, "conclusion": conclusion}


# A merge of a pull request that started one of two groups.
GREEN = {
    "commits/merge": {"parents": [{"sha": "before"}, {"sha": "head"}], "commit": {"tree": {"sha": "files"}}},
    "commits/head": {"commit": {"tree": {"sha": "files"}}},
    "compare/before...head": {"behind_by": 0},
    f"{RUNS} head": {"workflow_runs": [run(7, "head", "pull_request")]},
    f"{RUNS} merge": {"workflow_runs": []},
    f"{RUNS} before": {"workflow_runs": [run(5, "before", "push")]},
    "actions/runs/7/jobs": {"jobs": [job("changes (main)"), job("texts", "skipped"), job("board / build"), job("board / browser"), job("ci-ok")]},
}


class AlreadyTested(unittest.TestCase):
    def decide(self, change=lambda answers: None, event="push"):
        answers = copy.deepcopy(GREEN)
        change(answers)
        for answer in answers.values():
            for kind in {"jobs", "workflow_runs"} & answer.keys():
                answer.setdefault("total_count", len(answer[kind]))

        class GitHub(BaseHTTPRequestHandler):
            def do_GET(self):
                address = urllib.parse.urlparse(self.path)
                key = address.path.removeprefix("/repos/some/repo/")
                if key == RUNS:
                    key += " " + urllib.parse.parse_qs(address.query)["head_sha"][0]
                self.send_response(200 if key in answers else 404)
                self.end_headers()
                self.wfile.write(json.dumps(answers.get(key)).encode())

            def log_message(self, *_):
                pass

        server = HTTPServer(("127.0.0.1", 0), GitHub)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            with tempfile.TemporaryDirectory() as folder:
                output, summary = Path(folder, "output"), Path(folder, "summary")
                subprocess.run([SCRIPT, "texts", "board"], check=True, timeout=30, capture_output=True, env=dict(
                    os.environ, GITHUB_API_URL=f"http://127.0.0.1:{server.server_port}", GITHUB_REPOSITORY="some/repo",
                    GITHUB_SHA="merge", GITHUB_EVENT_NAME=event, GITHUB_TOKEN="made-up", GITHUB_OUTPUT=str(output), GITHUB_STEP_SUMMARY=str(summary)))
                return output.read_text().split(), summary.read_text()
        finally:
            server.shutdown()
            server.server_close()

    def test_a_merge_of_tested_files_runs_nothing_again(self):
        output, summary = self.decide()
        self.assertEqual(output, ["texts=false", "board=false"])
        for evidence in ("https://example.com/7", "https://example.com/5", "`files`"):
            self.assertIn(evidence, summary)

    def test_everything_runs_without_a_proof(self):
        def pull_request(**more):
            return lambda answers: answers[f"{RUNS} head"]["workflow_runs"][0].update(more)

        cases = {
            "a direct push": lambda answers: answers["commits/merge"]["parents"].pop(),
            "other files": lambda answers: answers["commits/head"]["commit"]["tree"].update(sha="others"),
            "an older main": lambda answers: answers["compare/before...head"].update(behind_by=1),
            "no run": lambda answers: answers[f"{RUNS} head"]["workflow_runs"].clear(),
            "a red run": pull_request(conclusion="failure"),
            "a run that isn't over": pull_request(conclusion=None),
            "a second, red run": lambda answers: answers[f"{RUNS} head"]["workflow_runs"].append(
                run(8, "head", "pull_request", conclusion="failure")),
            "a fork": pull_request(head_repository={"id": 2}),
            "a fork that is gone": pull_request(head_repository=None),
            "a pull request into another branch": lambda answers: answers["actions/runs/7/jobs"]["jobs"][0].update(
                name="changes (other)"),
            "a run without its last job": lambda answers: answers["actions/runs/7/jobs"]["jobs"].pop(),
            "a last job that was cancelled": lambda answers: answers["actions/runs/7/jobs"]["jobs"][-1].update(conclusion="cancelled"),
            "more jobs than shown": lambda answers: answers["actions/runs/7/jobs"].update(total_count=101),
            "more runs than shown": lambda answers: answers[f"{RUNS} head"].update(total_count=101),
            "no answer": lambda answers: answers.pop("actions/runs/7/jobs"),
        }
        for name, change in cases.items():
            with self.subTest(name):
                self.assertEqual(self.decide(change)[0], ["texts=true", "board=true"])

    def test_the_queue_goes_by_the_pull_request_and_never_by_its_own_run(self):
        def own_run(answers):
            answers[f"{RUNS} merge"]["workflow_runs"].append(run(9, "merge", "merge_group", conclusion=None))

        def other_files(answers):
            own_run(answers)
            answers["commits/head"]["commit"]["tree"].update(sha="others")

        self.assertEqual(self.decide(own_run, "merge_group")[0], ["texts=false", "board=false"])
        self.assertEqual(self.decide(other_files, "merge_group")[0], ["texts=true", "board=true"])

    def test_main_goes_by_what_the_queue_tested(self):
        def queue(jobs, **more):
            def change(answers):
                # Behind another pull request in the queue, the merge holds other files than the pull request.
                answers["commits/head"]["commit"]["tree"].update(sha="others")
                answers[f"{RUNS} merge"]["workflow_runs"].append(
                    run(9, "merge", "merge_group", **{"head_branch": "gh-readonly-queue/main/pr-1-before", **more}))
                answers["actions/runs/9/jobs"] = {"jobs": jobs}
            return change

        jobs = [job("texts", "skipped"), job("board / build"), job("board / browser"), job("ci-ok")]
        output, summary = self.decide(queue(jobs))
        self.assertEqual(output, ["texts=false", "board=false"])
        for evidence in ("https://example.com/9", "https://example.com/5"):
            self.assertIn(evidence, summary)

        def after_a_red_main(answers):
            queue(jobs)(answers)
            answers[f"{RUNS} before"]["workflow_runs"][0].update(conclusion="failure")
        self.assertEqual(self.decide(after_a_red_main)[0], ["texts=true", "board=false"])
        for name, change in {
            "red": queue(jobs, conclusion="failure"),
            "not over": queue(jobs, conclusion=None),
            "for another branch": queue(jobs, head_branch="gh-readonly-queue/other/pr-1-before"),
            "without its last job": queue(jobs[:-1]),
        }.items():
            with self.subTest(name):
                self.assertEqual(self.decide(change)[0], ["texts=true", "board=true"])

        # The pull request's own proof doesn't stand against a red queue.
        def red(answers):
            queue(jobs, conclusion="failure")(answers)
            answers["commits/head"]["commit"]["tree"].update(sha="files")
        self.assertEqual(self.decide(red)[0], ["texts=true", "board=true"])

    def test_a_group_that_was_skipped_needs_a_green_main(self):
        def main(*found):
            return lambda answers: answers[f"{RUNS} before"].update(workflow_runs=list(found))

        green, red = run(5, "before", "push"), run(6, "before", "push", conclusion="failure")
        for name, change in {
            "red": main(red),
            "none": main(),
            "red after green": main(green, red),
            "a red weekly run after green": main(green, run(6, "before", "schedule", head_branch="main", conclusion="failure")),
            "not over": main(green, run(6, "before", "push", conclusion=None)),
            "green on another branch": main(run(5, "before", "push", head_branch="other")),
            "green in a pull request from a branch called main": main(run(5, "before", "pull_request", head_branch="main")),
            "more runs than shown": lambda answers: answers[f"{RUNS} before"].update(total_count=101),
        }.items():
            with self.subTest(name):
                self.assertEqual(self.decide(change)[0], ["texts=true", "board=false"])
        self.assertEqual(self.decide(main(run(4, "before", "push", conclusion="failure"), green))[0], ["texts=false", "board=false"])
        # A job that has another name now left no trace, so nobody knows what happened to it.
        self.assertEqual(self.decide(lambda answers: answers["actions/runs/7/jobs"]["jobs"].pop(1))[0], ["texts=true", "board=false"])


if __name__ == "__main__":
    unittest.main()
