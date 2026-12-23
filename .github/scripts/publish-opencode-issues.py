"""Publish validated OpenCode output to the current GitHub repository."""

import json
import os
from pathlib import Path
import re
import subprocess


ISSUES = f"repos/{os.environ['GITHUB_REPOSITORY']}/issues"
SOURCE = int(os.environ["ISSUE_NUMBER"])
ANSWER = Path(os.environ["RUNNER_TEMP"]) / "opencode-answer.md"
PREPARED_LABEL = "agent-prepared"
BOT = "github-actions[bot]"


def github(path, *, payload=None, paginate=False):
    command = ["gh", "api", path]
    if paginate:
        command += ["--paginate", "--slurp"]
    if payload is not None:
        command += ["--method", "POST", "--input", "-"]
    response = subprocess.run(
        command,
        input=json.dumps(payload) if payload is not None else None,
        text=True,
        stdout=subprocess.PIPE,
        check=True,
    )
    result = json.loads(response.stdout)
    return [issue for page in result for issue in page] if paginate else result


def read_plan():
    answer = ANSWER.read_text(encoding="utf-8").strip()
    fenced = re.fullmatch(r"```(?:json)?\s*\n(.*)\n```", answer, re.DOTALL)
    plan = json.loads(fenced[1] if fenced else answer)
    if not isinstance(plan, dict):
        raise ValueError("OpenCode must return a JSON object")
    if "error" in plan:
        ANSWER.write_text(str(plan["error"])[:2000] + "\n", encoding="utf-8")
        return None
    return plan


def validate_issue(issue):
    if not isinstance(issue, dict):
        raise ValueError("Every proposed issue must be an object")
    for field, limit in (("title", 256), ("body", 50000)):
        value = issue.get(field)
        if not isinstance(value, str) or not value.strip() or len(value) > limit:
            raise ValueError(f"Invalid issue {field}")
    if len(issue["title"].splitlines()) != 1:
        raise ValueError("An issue title must be one line")


def validate_tickets(tickets):
    if not isinstance(tickets, list) or not 1 <= len(tickets) <= 10:
        raise ValueError("Expected between one and ten tickets")
    for index, ticket in enumerate(tickets, start=1):
        validate_issue(ticket)
        blockers = ticket.get("blocked_by")
        if not isinstance(blockers, list):
            raise ValueError(f"Ticket {index}: blocked_by must be an array, got {type(blockers).__name__}")
        if any(type(blocker) is not int or not 1 <= blocker < index for blocker in blockers):
            raise ValueError(f"Ticket {index}: blocked_by must contain only integers from 1 to {index - 1}")


def publish(issue, marker, introduction, parent, prepared, children):
    existing = next(
        (item for item in prepared if (item.get("body") or "").endswith(marker)),
        None,
    )
    if existing is None:
        existing = github(
            ISSUES,
            payload={
                "title": issue["title"].strip(),
                "body": f"{introduction}\n\n{issue['body'].strip()}\n\n{marker}",
                "labels": [PREPARED_LABEL],
            },
        )
    if existing["id"] not in children:
        github(f"{ISSUES}/{parent}/sub_issues", payload={"sub_issue_id": existing["id"]})
    return existing


def main():
    plan = read_plan()
    if plan is None:
        return

    mode = os.environ["MODE"]
    if mode == "to-spec":
        validate_issue(plan)
        parent = SOURCE
    else:
        validate_tickets(plan.get("tickets"))
        parent = int(os.environ["SPEC_NUMBER"])

    prepared = [
        issue
        for issue in github(
            f"{ISSUES}?state=all&labels={PREPARED_LABEL}&per_page=100", paginate=True
        )
        if issue["user"]["login"] == BOT
    ]
    children = {
        issue["id"]
        for issue in github(f"{ISSUES}/{parent}/sub_issues?per_page=100", paginate=True)
    }
    if mode == "to-spec":
        spec = publish(
            plan, f"<!-- opencode-spec:{SOURCE} -->",
            f"Исходное обращение — #{SOURCE}.", parent, prepared, children,
        )
        summary = f"Спецификация опубликована в #{spec['number']}.\n"
    else:
        published = []
        for index, ticket in enumerate(plan["tickets"], start=1):
            issue = publish(
                ticket, f"<!-- opencode-ticket:{parent}:{index} -->",
                f"Спецификация — #{parent}. Исходное обращение — #{SOURCE}.",
                parent, prepared, children,
            )
            if ticket["blocked_by"]:
                endpoint = f"{ISSUES}/{issue['number']}/dependencies/blocked_by"
                linked = {item["id"] for item in github(f"{endpoint}?per_page=100", paginate=True)}
                for position in dict.fromkeys(ticket["blocked_by"]):
                    blocker = published[position - 1]
                    if blocker["id"] not in linked:
                        github(endpoint, payload={"issue_id": blocker["id"]})
            published.append(issue)
        summary = f"Тикеты спецификации #{parent}:\n\n" + "".join(
            f"- #{issue['number']}\n" for issue in published
        )
    ANSWER.write_text(summary, encoding="utf-8")


if __name__ == "__main__":
    main()
