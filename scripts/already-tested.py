#!/usr/bin/env python3
"""Says which groups of jobs a merge still has to run: already-tested.py <group>...

It is asked in the merge queue, for the commit that the queue made and would put on main, and again when main has it.
Each time a group runs unless it ran and is green for exactly these files: in the queue's run of this very commit, or in a
run of the pull request. A group that was left out proves nothing. A run counts only when all runs of its commit for the
same purpose are green to the end, for main, and from this repository. When GitHub doesn't answer, the group runs.
Writes <group>=true or false for GitHub Actions, and the reason with its evidence into the job's summary.
"""
import json
import os
import re
import sys
import urllib.parse
import urllib.request

WORKFLOW = ".github/workflows/ci.yml"


class NotProven(Exception):
    """Why the groups have to run."""


def need(truth, why):
    if not truth:
        raise NotProven(why)


def ask(path, **query):
    address = f"{os.environ['GITHUB_API_URL']}/repos/{os.environ['GITHUB_REPOSITORY']}/{path}"
    request = urllib.request.Request(
        address + ("?" + urllib.parse.urlencode(query) if query else ""),
        headers={"Authorization": f"Bearer {os.environ['GITHUB_TOKEN']}", "Accept": "application/vnd.github+json"})
    with urllib.request.urlopen(request, timeout=20) as answer:
        return json.load(answer)


def everything(path, kind, **query):
    """All that GitHub has. Its answers hold at most 100, and what is missing could be red."""
    answer = ask(path, per_page=100, **query)
    need(answer["total_count"] == len(answer[kind]), f"GitHub didn't show all {kind}.")
    return answer[kind]


def runs(commit, *events):
    found = everything("actions/workflows/ci.yml/runs", "workflow_runs", head_sha=commit)
    return [run for run in found if run["path"] == WORKFLOW and run["head_sha"] == commit and run["event"] in events]


def jobs_of(run):
    return everything(f"actions/runs/{run['id']}/jobs", "jobs", filter="latest")


def finished(run, jobs):
    """The jobs of a run that is green to the end. A run that is green as a whole can't lack one of its jobs."""
    need(run["conclusion"] == "success", f"Not green: {run['html_url']}")
    need(any(job["name"] == "ci-ok" and job["conclusion"] == "success" for job in jobs), f"Not tested to the end: {run['html_url']}")
    return jobs


def queued(commit):
    """The merge queue's green runs of this commit, each with its jobs."""
    found = runs(commit, "merge_group")
    for run in found:
        need(run["head_branch"].startswith("gh-readonly-queue/main/"), f"Not queued for main: {run['html_url']}")
    return [(run, finished(run, jobs_of(run))) for run in found]


def tested(commit):
    """The pull request's green runs that tested the files of this commit, each with its jobs."""
    merge = ask(f"commits/{commit}")
    need(len(merge["parents"]) == 2, "This is not the merge of a pull request.")
    head, tree = merge["parents"][1]["sha"], merge["commit"]["tree"]["sha"]
    found = []
    for run in runs(head, "pull_request"):
        need(run["head_repository"] and run["head_repository"]["id"] == run["repository"]["id"], "The pull request came from a fork.")
        # GitHub merges a pull request with its target for the run. The name of the first job says both.
        jobs = jobs_of(run)
        names = [re.fullmatch(r"changes \((.+), ([0-9a-f]+)\)", job["name"]) for job in jobs]
        target, made = next((name.groups() for name in names if name), (None, None))
        need(made, f"Nothing says what was tested: {run['html_url']}")
        if target != "main":
            continue
        finished(run, jobs)
        trial = ask(f"commits/{made}")
        if trial["commit"]["tree"]["sha"] == tree and [parent["sha"] for parent in trial["parents"]][1:] == [head]:
            found.append((run, jobs))
    need(found, "No run of the pull request tested these files.")
    return found


def ran(group, jobs):
    own = [job for job in jobs if job["name"].startswith(f"{group} / ")]
    return own and all(job["conclusion"] == "success" for job in own)


def attempt(step, *arguments):
    try:
        return step(*arguments), None
    except NotProven as why:
        return None, str(why)
    # Whatever is missing or unreadable in an answer must start the tests, not end them.
    except Exception as problem:
        return None, f"GitHub's answer could not be used: {problem!r}"


def main(groups):
    commit = os.environ["GITHUB_SHA"]
    # In the queue itself, its run for this commit is the one that asks.
    queue, why = attempt(queued, commit) if os.environ["GITHUB_EVENT_NAME"] == "push" else ([], None)
    # A queue that isn't green may not be passed over for another proof.
    left = [group for group in groups if not any(ran(group, jobs) for _, jobs in queue or [])]
    trials, why = (None, why) if why or not left else attempt(tested, commit)
    for group in groups:
        proof = next((run for run, jobs in (queue or []) + (trials or []) if ran(group, jobs)), None)
        line = (f"**{group}** is not run again. [This run]({proof['html_url']}) tested the same files." if proof
                else f"**{group}** runs. {why or 'It was left out before.'}")
        print(line)
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as summary:
            summary.write(f"- {line}\n")
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
            output.write(f"{group}={'false' if proof else 'true'}\n")


if __name__ == "__main__":
    main(sys.argv[1:])
