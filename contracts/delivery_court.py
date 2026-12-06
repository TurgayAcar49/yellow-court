# { "Depends": "py-genlayer:1jb45aa8ynh2a9c9xn3b7qqh8sm5q93hwfp7jqmwsfhh8jpz09h6" }

from genlayer import *
import json


class DeliveryCourt(gl.Contract):
    """Jury for a Yellow room that cannot judge the work itself.

    The contract does not move the room's funds. It stores one allocation.
    The three Yellow signers refuse every other split. Removing this
    contract leaves the room unable to close.
    """

    opened: bool
    judged: bool
    agreement: str
    delivery: str
    editor_note: str
    dispute: str
    reasoning: str
    pool_units: str
    client_units: str
    researcher_units: str
    editor_units: str

    def __init__(self):
        self.opened = False
        self.judged = False
        self.agreement = ""
        self.delivery = ""
        self.editor_note = ""
        self.dispute = ""
        self.reasoning = ""
        self.pool_units = "0"
        self.client_units = "0"
        self.researcher_units = "0"
        self.editor_units = "0"

    @gl.public.write
    def open_case(self, agreement: str, pool_units: int) -> None:
        if self.opened:
            raise Exception("case already open")
        if pool_units <= 0:
            raise Exception("pool must be positive")
        if agreement.strip() == "":
            raise Exception("agreement is empty")
        self.agreement = agreement
        self.pool_units = str(pool_units)
        self.opened = True

    @gl.public.write
    def submit_delivery(self, delivery: str) -> None:
        if not self.opened:
            raise Exception("open the case first")
        if self.delivery != "":
            raise Exception("delivery already filed")
        if delivery.strip() == "":
            raise Exception("delivery is empty")
        self.delivery = delivery

    @gl.public.write
    def submit_editor_note(self, note: str) -> None:
        if not self.opened:
            raise Exception("open the case first")
        if self.editor_note != "":
            raise Exception("editor note already filed")
        if note.strip() == "":
            raise Exception("editor note is empty")
        self.editor_note = note

    @gl.public.write
    def submit_dispute(self, dispute: str) -> None:
        if self.delivery == "" or self.editor_note == "":
            raise Exception("file the delivery and the editor note first")
        if self.dispute != "":
            raise Exception("dispute already filed")
        if dispute.strip() == "":
            raise Exception("dispute is empty")
        self.dispute = dispute

    @gl.public.write
    def judge(self) -> str:
        if self.judged:
            raise Exception("already judged")
        if self.agreement == "" or self.delivery == "" or self.editor_note == "" or self.dispute == "":
            raise Exception("the case is incomplete")

        agreement = self.agreement
        delivery = self.delivery
        editor_note = self.editor_note
        dispute = self.dispute
        pool = int(self.pool_units)

        def lead() -> str:
            prompt = f"""You are the GenLayer jury for a Yellow settlement room.
The room can hold funds and count signatures. It cannot decide whether delivered work was acceptable. You can.

Read the agreement and apply its payment table exactly. Do not invent a different formula.
Decide three integer allocations: client_units, researcher_units, editor_units.
Each must be zero or greater. Together they must sum to exactly {pool}.

Agreement:
{agreement}

Researcher memo:
{delivery}

Editor note:
{editor_note}

Client dispute:
{dispute}

Return JSON only, with no markdown fence:
{{
  "reasoning": "one or two sentences",
  "client_units": 0,
  "researcher_units": 0,
  "editor_units": 0
}}
"""
            raw = gl.nondet.exec_prompt(prompt, response_format="json")
            if isinstance(raw, dict):
                data = raw
            else:
                text = str(raw).replace("```json", "").replace("```", "").strip()
                start = text.find("{")
                end = text.rfind("}")
                if start >= 0 and end > start:
                    text = text[start : end + 1]
                if text == "":
                    raise Exception("jury returned empty text")
                data = json.loads(text)
            client_units = int(data["client_units"])
            researcher_units = int(data["researcher_units"])
            editor_units = int(data["editor_units"])
            if client_units < 0 or researcher_units < 0 or editor_units < 0:
                raise Exception("negative allocation")
            if client_units + researcher_units + editor_units != pool:
                raise Exception("allocation does not conserve the pool")
            return json.dumps(
                {
                    "reasoning": str(data["reasoning"]),
                    "client_units": client_units,
                    "researcher_units": researcher_units,
                    "editor_units": editor_units,
                }
            )

        result = gl.eq_principle.prompt_comparative(
            lead,
            "client_units, researcher_units, and editor_units must be exactly the same integers. reasoning may differ.",
        )
        parsed = json.loads(result) if isinstance(result, str) else result
        client_units = int(parsed["client_units"])
        researcher_units = int(parsed["researcher_units"])
        editor_units = int(parsed["editor_units"])
        if client_units < 0 or researcher_units < 0 or editor_units < 0:
            raise Exception("negative allocation")
        if client_units + researcher_units + editor_units != pool:
            raise Exception("allocation does not conserve the pool")

        self.client_units = str(client_units)
        self.researcher_units = str(researcher_units)
        self.editor_units = str(editor_units)
        self.reasoning = str(parsed["reasoning"])
        self.judged = True
        return self.get_verdict()

    @gl.public.view
    def get_verdict(self) -> str:
        if not self.judged:
            return ""
        return json.dumps(
            {
                "reasoning": self.reasoning,
                "client_units": int(self.client_units),
                "researcher_units": int(self.researcher_units),
                "editor_units": int(self.editor_units),
            }
        )

    @gl.public.view
    def get_judged(self) -> bool:
        return self.judged
