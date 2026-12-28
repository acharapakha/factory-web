#!/usr/bin/env python3
"""Says which groups of jobs a merge still has to run: already-tested.py <group>...

It is asked in the merge queue, for the commit that the queue made and would put on main, and again when main has it.
On main, a group isn't run again when every run of the same commit in the queue is green, and the group ran there, or it was
skipped there and the newest run of main before the merge is green.

A merge also often holds exactly the files that its pull request was tested with. Then a group isn't run again when all of
this is true, and in every other case it runs, also when GitHub doesn't answer:
- the commit is a merge, its files are those of the pull request's last commit, and that commit contains the main before it;
- every CI run of that commit was for a pull request of this repository into main, and is green;
- the group ran there, or it was skipped there and the newest run of main before the merge is green.
Writes <group>=true or false for GitHub Actions, and the reason with its evidence into the job's summary.
"""
import json
import os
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


def queued(commit):
    """The merge queue's green runs of this very commit, each with its jobs. A group that they skipped needs another proof."""
    proofs = runs(commit, "merge_group")
    for run in proofs:
        need(run["head_branch"].startswith("gh-readonly-queue/main/"), f"Not queued for main: {run['html_url']}")
        need(run["conclusion"] == "success", f"Not green: {run['html_url']}")
        run["jobs"] = everything(f"actions/runs/{run['id']}/jobs", "jobs", filter="latest")
        need(any(job["name"] == "ci-ok" and job["conclusion"] == "success" for job in run["jobs"]),
             f"Not tested to the end: {run['html_url']}")
    return proofs


def ran(group, proofs):
    """The run in which this group ran and is green."""
    for run in proofs:
        jobs = [job for job in run["jobs"] if job["name"].startswith(f"{group} / ")]
        if jobs and all(job["conclusion"] == "success" for job in jobs):
            return run
    return None


def tested(commit):
    """The pull request's green runs that tested the files of this commit, each with its jobs, and main before it."""
    merge = ask(f"commits/{commit}")
    need(len(merge["parents"]) == 2, "This is not the merge of a pull request.")
    before, head = (parent["sha"] for parent in merge["parents"])
    tree = merge["commit"]["tree"]["sha"]
    need(ask(f"commits/{head}")["commit"]["tree"]["sha"] == tree, "The merge holds other files than the pull request.")
    need(ask(f"compare/{before}...{head}")["behind_by"] == 0, "The pull request didn't contain the main before it.")
    proofs = runs(head, "pull_request")
    need(proofs, "The pull request has no run.")
    for run in proofs:
        need(run["head_repository"] and run["head_repository"]["id"] == run["repository"]["id"], "The pull request came from a fork.")
        need(run["conclusion"] == "success", f"Not green: {run['html_url']}")
        run["jobs"] = everything(f"actions/runs/{run['id']}/jobs", "jobs", filter="latest")
        # The files are the same, so the workflow is too, and a run that is green as a whole can't lack one of its jobs.
        # The name of the first job says what the pull request went into when it was tested.
        green = {job["name"] for job in run["jobs"] if job["conclusion"] == "success"}
        need({"changes (main)", "ci-ok"} <= green, f"Not tested for main, or not to the end: {run['html_url']}")
    return proofs, before, tree


def skipped(group, run):
    return any(job["name"] == group and job["conclusion"] == "skipped" for job in run["jobs"])


def green_main(before):
    """The newest run of this commit of main."""
    # A pull request can come from a branch that is called main as well, so its runs don't count here.
    mains = [main for main in runs(before, "push", "schedule", "workflow_dispatch") if main["head_branch"] == "main"]
    newest = max(mains, key=lambda main: main["run_number"], default=None)
    need(newest and newest["conclusion"] == "success", "The change held nothing for it, but main's run before isn't green.")
    return newest


def unchanged(group, commit, run):
    """Why a group doesn't have to run that the merge queue skipped behind another pull request."""
    need(skipped(group, run), f"The merge queue didn't run {group}.")
    newest = green_main(ask(f"commits/{commit}")["parents"][0]["sha"])
    return f"[The merge queue's run]({run['html_url']}) found no change for it, and [main's run before]({newest['html_url']}) is green."


def reason(group, proofs, before, tree):
    """Why this group doesn't have to run again."""
    if run := ran(group, proofs):
        return f"[The pull request's run]({run['html_url']}) tested the same files (tree `{tree}`)."
    run = proofs[0]
    need(skipped(group, run), f"The pull request didn't run {group}.")
    newest = green_main(before)
    return (f"[The pull request's run]({run['html_url']}) found no change for it (tree `{tree}`), "
            f"and [main's run before]({newest['html_url']}) is green.")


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
    queue, red = attempt(queued, commit) if os.environ["GITHUB_EVENT_NAME"] == "push" else ([], None)
    # A queue that isn't green may not be passed over for an older proof.
    facts, why = (None, red) if red else attempt(tested, commit)
    for group in groups:
        if run := ran(group, queue or []):
            proof, missing = f"[The merge queue's run]({run['html_url']}) tested this commit.", None
        else:
            proof, missing = attempt(reason, group, *facts) if facts else (None, why)
            if queue and not proof:
                proof, missing = attempt(unchanged, group, commit, queue[0])
        line = f"**{group}** is not run again. {proof}" if proof else f"**{group}** runs. {missing}"
        print(line)
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as summary:
            summary.write(f"- {line}\n")
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
            output.write(f"{group}={'false' if proof else 'true'}\n")


if __name__ == "__main__":
    main(sys.argv[1:])
