#!/usr/bin/env python3
"""Says which groups of jobs a push to main still has to run: already-tested.py <group>...

A merge often holds exactly the files that its pull request was tested with. A group isn't run again when all of this is
true, and in every other case it runs, also when GitHub doesn't answer:
- the push is a merge, its files are those of the pull request's last commit, and that commit contains the main before it;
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


def tested(commit):
    """The pull request's green runs that tested the files of this commit, each with its jobs, and main before it."""
    merge = ask(f"commits/{commit}")
    need(len(merge["parents"]) == 2, "This push is not the merge of a pull request.")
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


def reason(group, proofs, before, tree):
    """Why this group doesn't have to run again."""
    for run in proofs:
        jobs = [job for job in run["jobs"] if job["name"].startswith(f"{group} / ")]
        if jobs and all(job["conclusion"] == "success" for job in jobs):
            return f"[The pull request's run]({run['html_url']}) tested the same files (tree `{tree}`)."
    run = proofs[0]
    need(any(job["name"] == group and job["conclusion"] == "skipped" for job in run["jobs"]), f"The pull request didn't run {group}.")
    # A pull request can come from a branch that is called main as well, so its runs don't count here.
    mains = [main for main in runs(before, "push", "schedule", "workflow_dispatch") if main["head_branch"] == "main"]
    newest = max(mains, key=lambda main: main["run_number"], default=None)
    need(newest and newest["conclusion"] == "success", "The pull request changed nothing for it, but main's run before isn't green.")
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
    facts, why = attempt(tested, os.environ["GITHUB_SHA"])
    for group in groups:
        proof, missing = attempt(reason, group, *facts) if facts else (None, why)
        line = f"**{group}** is not run again. {proof}" if proof else f"**{group}** runs. {missing}"
        print(line)
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as summary:
            summary.write(f"- {line}\n")
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
            output.write(f"{group}={'false' if proof else 'true'}\n")


if __name__ == "__main__":
    main(sys.argv[1:])
