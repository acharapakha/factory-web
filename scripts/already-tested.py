#!/usr/bin/env python3
"""Says which groups of jobs a merge still has to run: already-tested.py <group>... [--unchanged <group>...]

It is asked in the merge queue, for the commit that the queue made and would put on main, and again when main has it.
Each time a group runs unless one of these proves it, also when GitHub doesn't answer:
- It ran and is green for exactly these files: in the queue's run of this very commit, or in a run of the pull request.
- It has no change since a commit that is itself proven: since what the queue or main had before (--unchanged), or since
  what a run of the pull request compared exactly these files with. A commit is proven by main's newest finished run, or
  by the queue's while main has none.
A run counts only when all runs of its commit for the same purpose are green to the end, for main, and from this repository.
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


def finished(run):
    """The jobs of a run that is green to the end. A run that is green as a whole can't lack one of its jobs."""
    need(run["conclusion"] == "success", f"Not green: {run['html_url']}")
    jobs = everything(f"actions/runs/{run['id']}/jobs", "jobs", filter="latest")
    need(any(job["name"] == "ci-ok" and job["conclusion"] == "success" for job in jobs), f"Not tested to the end: {run['html_url']}")
    return jobs


def queued(commit):
    """The merge queue's green runs of this commit, each with its jobs."""
    found = runs(commit, "merge_group")
    for run in found:
        need(run["head_branch"].startswith("gh-readonly-queue/main/"), f"Not queued for main: {run['html_url']}")
    return [(run, finished(run)) for run in found]


def proven(base):
    """The green run of a commit since which a group has no change."""
    # A pull request can come from a branch that is called main as well, so its runs don't count here.
    mains = [run for run in runs(base, "push", "schedule", "workflow_dispatch") if run["head_branch"] == "main" and run["conclusion"]]
    if mains:
        newest = max(mains, key=lambda run: run["run_number"])
        need(newest["conclusion"] == "success", f"It has no change, but what it was compared with isn't green: {newest['html_url']}")
        return newest
    queue = queued(base)
    need(queue, "It has no change, but what it was compared with isn't proven.")
    return queue[0][0]


def tested(commit):
    """The pull request's green runs that tested the files of this commit, each with its jobs and what it compared them with."""
    merge = ask(f"commits/{commit}")
    need(len(merge["parents"]) == 2, "This is not the merge of a pull request.")
    head, tree = merge["parents"][1]["sha"], merge["commit"]["tree"]["sha"]
    found = []
    for run in runs(head, "pull_request"):
        need(run["head_repository"] and run["head_repository"]["id"] == run["repository"]["id"], "The pull request came from a fork.")
        jobs = finished(run)
        # GitHub merges a pull request with main for its run. The name of the first job says which commit that was.
        names = [re.fullmatch(r"changes \(main, ([0-9a-f]+)\)", job["name"]) for job in jobs]
        made = next((name[1] for name in names if name), None)
        need(made, f"Not tested for main: {run['html_url']}")
        trial = ask(f"commits/{made}")
        if trial["commit"]["tree"]["sha"] == tree and [parent["sha"] for parent in trial["parents"]][1:] == [head]:
            found.append((run, jobs, trial["parents"][0]["sha"]))
    need(found, "No run of the pull request tested these files.")
    return found


def ran(group, jobs):
    own = [job for job in jobs if job["name"].startswith(f"{group} / ")]
    return own and all(job["conclusion"] == "success" for job in own)


def skipped(group, jobs):
    return any(job["name"] == group and job["conclusion"] == "skipped" for job in jobs)


def attempt(step, *arguments):
    try:
        return step(*arguments), None
    except NotProven as why:
        return None, str(why)
    # Whatever is missing or unreadable in an answer must start the tests, not end them.
    except Exception as problem:
        return None, f"GitHub's answer could not be used: {problem!r}"


def decide(changed, same):
    """Each group with the proof for it, or None and why there is none."""
    commit = os.environ["GITHUB_SHA"]
    # In the queue itself, its run for this commit is the one that asks.
    queue, red = attempt(queued, commit) if os.environ["GITHUB_EVENT_NAME"] == "push" else ([], None)
    if red:
        # A queue that isn't green may not be passed over for another proof.
        return dict.fromkeys(changed + same, (None, red))
    trials, why = attempt(tested, commit)
    proofs = {}
    for group in changed + same:
        runs_of_it = [run for run, jobs, *_ in queue + (trials or []) if ran(group, jobs)]
        if runs_of_it:
            proofs[group] = f"[This run]({runs_of_it[0]['html_url']}) tested the same files.", None
            continue
        bases = [os.environ["BASE"]] if group in same else []
        bases += [base for _, jobs, base in trials or [] if skipped(group, jobs)]
        proofs[group] = None, why or "The pull request didn't run it."
        for base in dict.fromkeys(bases):
            run, missing = attempt(proven, base)
            proofs[group] = run and f"It has no change since `{base}`, and [the run of that]({run['html_url']}) is green.", missing
            if run:
                break
    return proofs


def main(arguments):
    split = arguments.index("--unchanged") if "--unchanged" in arguments else len(arguments)
    for group, (proof, missing) in decide(arguments[:split], arguments[split + 1:]).items():
        line = f"**{group}** is not run again. {proof}" if proof else f"**{group}** runs. {missing}"
        print(line)
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as summary:
            summary.write(f"- {line}\n")
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
            output.write(f"{group}={'false' if proof else 'true'}\n")


if __name__ == "__main__":
    main(sys.argv[1:])
