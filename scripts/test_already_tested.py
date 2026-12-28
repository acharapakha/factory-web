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


def queue(number, commit, **more):
    return run(number, commit, "merge_group", **{"head_branch": "gh-readonly-queue/main/pr-1-before", **more})


def job(name, conclusion="success"):
    return {"name": name, "conclusion": conclusion}


# A merge of a pull request that started one of two groups.
GREEN = {
    "commits/merge": {"parents": [{"sha": "before"}, {"sha": "head"}], "commit": {"tree": {"sha": "files"}}},
    # What GitHub made of the pull request and main for the run.
    "commits/7a1": {"parents": [{"sha": "before"}, {"sha": "head"}], "commit": {"tree": {"sha": "files"}}},
    f"{RUNS} head": {"workflow_runs": [run(7, "head", "pull_request")]},
    f"{RUNS} merge": {"workflow_runs": []},
    f"{RUNS} before": {"workflow_runs": [run(5, "before", "push")]},
    "actions/runs/7/jobs": {"jobs": [job("changes (main, 7a1)"), job("texts", "skipped"), job("board / build"), job("board / browser"), job("ci-ok")]},
}


class AlreadyTested(unittest.TestCase):
    def decide(self, change=lambda answers: None, event="push", *groups):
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
                subprocess.run([SCRIPT, *(groups or ("texts", "board"))], check=True, timeout=30, capture_output=True, env=dict(
                    os.environ, GITHUB_API_URL=f"http://127.0.0.1:{server.server_port}", GITHUB_REPOSITORY="some/repo",
                    GITHUB_SHA="merge", GITHUB_EVENT_NAME=event, GITHUB_TOKEN="made-up", BASE="before",
                    GITHUB_OUTPUT=str(output), GITHUB_STEP_SUMMARY=str(summary)))
                return output.read_text().split(), summary.read_text()
        finally:
            server.shutdown()
            server.server_close()

    def test_a_merge_of_tested_files_runs_nothing_again(self):
        output, summary = self.decide()
        self.assertEqual(output, ["texts=false", "board=false"])
        for evidence in ("https://example.com/7", "https://example.com/5"):
            self.assertIn(evidence, summary)

    def test_a_group_that_was_skipped_goes_by_what_its_run_was_compared_with(self):
        # Main moved on, and yet the files are the same.
        def moved(answers):
            answers["commits/7a1"]["parents"][0].update(sha="older")
            answers[f"{RUNS} older"] = {"workflow_runs": [run(4, "older", "push", conclusion="failure")]}
        self.assertEqual(self.decide(moved)[0], ["texts=true", "board=false"])

    def test_everything_runs_without_a_proof(self):
        def pull_request(**more):
            return lambda answers: answers[f"{RUNS} head"]["workflow_runs"][0].update(more)

        cases = {
            "a direct push": lambda answers: answers["commits/merge"]["parents"].pop(),
            "other files": lambda answers: answers["commits/7a1"]["commit"]["tree"].update(sha="others"),
            "another commit of the pull request": lambda answers: answers["commits/7a1"]["parents"][1].update(sha="older"),
            "no run": lambda answers: answers[f"{RUNS} head"]["workflow_runs"].clear(),
            "a red run": pull_request(conclusion="failure"),
            "a run that isn't over": pull_request(conclusion=None),
            "a second, red run": lambda answers: answers[f"{RUNS} head"]["workflow_runs"].append(
                run(8, "head", "pull_request", conclusion="failure")),
            "a fork": pull_request(head_repository={"id": 2}),
            "a fork that is gone": pull_request(head_repository=None),
            "a pull request into another branch": lambda answers: answers["actions/runs/7/jobs"]["jobs"][0].update(
                name="changes (other, 7a1)"),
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
            answers[f"{RUNS} merge"]["workflow_runs"].append(queue(9, "merge", conclusion=None))

        def other_files(answers):
            own_run(answers)
            answers["commits/7a1"]["commit"]["tree"].update(sha="others")

        self.assertEqual(self.decide(own_run, "merge_group")[0], ["texts=false", "board=false"])
        self.assertEqual(self.decide(other_files, "merge_group")[0], ["texts=true", "board=true"])

    def test_the_queue_runs_a_group_without_a_change_unless_its_base_is_proven(self):
        def base(*found, jobs=(job("ci-ok"),)):
            def change(answers):
                answers[f"{RUNS} before"].update(workflow_runs=list(found))
                answers["actions/runs/6/jobs"] = {"jobs": list(jobs)}
            return change

        def decide(change):
            return self.decide(change, "merge_group", "board", "--unchanged", "texts")

        output, summary = decide(base(run(5, "before", "push")))
        self.assertEqual(output, ["board=false", "texts=false"])
        self.assertIn("https://example.com/5", summary)
        # The queue's run of a commit is over before main's run of it is.
        for main in ([], [run(8, "before", "push", conclusion=None)]):
            self.assertEqual(decide(base(queue(6, "before"), *main))[0], ["board=false", "texts=false"])
        for name, change in {
            "red": base(run(5, "before", "push", conclusion="failure")),
            "red on main after the queue": base(queue(6, "before"), run(8, "before", "push", conclusion="failure")),
            "red on main before a run that isn't over": base(queue(6, "before"), run(8, "before", "push"),
                run(9, "before", "schedule", head_branch="main", conclusion="failure"),
                run(10, "before", "workflow_dispatch", head_branch="main", conclusion=None)),
            "none": base(),
            "not over": base(run(5, "before", "push", conclusion=None)),
            "not over in the queue": base(queue(6, "before", conclusion=None)),
            "not to the end": base(queue(6, "before"), jobs=[]),
        }.items():
            with self.subTest(name):
                self.assertEqual(decide(change)[0], ["board=false", "texts=true"])

    def test_a_run_counts_for_every_group_that_it_ran(self):
        def two(first, second):
            def change(answers):
                answers[f"{RUNS} before"].update(workflow_runs=[])
                answers[f"{RUNS} head"]["workflow_runs"] = [run(first, "head", "pull_request"), run(second, "head", "pull_request")]
                answers["actions/runs/8/jobs"] = {"jobs": [job("changes (main, 7a1)"), job("texts / build"), job("board", "skipped"), job("ci-ok")]}
            return change

        # Neither the order of the runs nor a base without a proof takes a proof away.
        for order in ((7, 8), (8, 7)):
            self.assertEqual(self.decide(two(*order), "merge_group", "board", "--unchanged", "texts")[0], ["board=false", "texts=false"])

    def test_main_goes_by_what_the_queue_ran(self):
        def queued(jobs=(job("texts", "skipped"), job("board / build"), job("ci-ok")), files="others", **more):
            def change(answers):
                answers["commits/7a1"]["commit"]["tree"].update(sha=files)
                answers[f"{RUNS} merge"]["workflow_runs"].append(queue(9, "merge", **more))
                answers["actions/runs/9/jobs"] = {"jobs": list(jobs)}
            return change

        # Behind another pull request in the queue, the merge holds other files than the pull request.
        output, summary = self.decide(queued(), "push", "board", "--unchanged", "texts")
        self.assertEqual(output, ["board=false", "texts=false"])
        for evidence in ("https://example.com/9", "https://example.com/5"):
            self.assertIn(evidence, summary)

        # The queue left out what the pull request had proven, and that proof is gone.
        def gone(answers):
            queued([job("texts / build"), job("board", "skipped"), job("ci-ok")], files="files")(answers)
            answers[f"{RUNS} head"]["workflow_runs"][0].update(conclusion="failure")
        self.assertEqual(self.decide(gone)[0], ["texts=false", "board=true"])
        for name, change in {
            "red": queued(conclusion="failure"),
            "red, though the pull request was green with the same files": queued(files="files", conclusion="failure"),
            "not over": queued(conclusion=None),
            "for another branch": queued(head_branch="gh-readonly-queue/other/pr-1-before"),
            "without its last job": queued([job("board / build")]),
        }.items():
            with self.subTest(name):
                self.assertEqual(self.decide(change)[0], ["texts=true", "board=true"])

    def test_a_group_that_was_skipped_needs_a_green_main(self):
        def main(*found):
            return lambda answers: answers[f"{RUNS} before"].update(workflow_runs=list(found))

        green, red = run(5, "before", "push"), run(6, "before", "push", conclusion="failure")
        for name, change in {
            "red": main(red),
            "none": main(),
            "red after green": main(green, red),
            "a red weekly run after green": main(green, run(6, "before", "schedule", head_branch="main", conclusion="failure")),
            "not over": main(run(6, "before", "push", conclusion=None)),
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
