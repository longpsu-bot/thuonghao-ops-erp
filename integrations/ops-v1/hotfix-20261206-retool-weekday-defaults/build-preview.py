"""Build a draft-only Retool Admin archive from the verified Toolscript export."""

import argparse
import hashlib
import json
import re
from pathlib import Path
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parent
PRODUCTION_ID = "d60a4184-00cf-11f1-9a3a-278232cf3471"
SCREEN = "src/schooldefault.rsx"
POSITIONS = ".positions/.schooldefault.positions.json"
FILES = {
    SCREEN: "fc62a603b40240ecead253767fd12747b42cc25e344bcf6c5d19b7732e55d24f",
    POSITIONS: "820f98f129c7f0d0ab40fa9f30d096016f977bba87e897efdb7de33071aaf1b9",
    "lib/q_school_defaults_load.sql": "23705209fc4806ded70b0b2e16f5251695f602232ec7c7e504e1134b15e9f3fe",
    "lib/q_school_defaults_upsert.sql": "d8a433a2785480515d2f7e16737e17de0eb9c07bf272f4f0ce69b1f8273af0e4",
    "lib/js_save_school_defaults.js": "35447ce9108b83753898c477e6846cfa2b83653b61aa56446d7722a29f946f85",
}
TRANSFORMER = "lib/tr_school_defaults_for_day.js"


def replace_once(source, old, new):
    if source.count(old) != 1:
        raise ValueError(f"Expected one Retool control anchor: {old}")
    return source.replace(old, new, 1)


def edit_screen(source):
    controls = (ROOT / "weekday-controls.rsx").read_text(encoding="utf-8")
    transformer = (
        '  <Function\n    id="tr_school_defaults_for_day"\n'
        '    funcBody={include("../lib/tr_school_defaults_for_day.js", "string")}\n'
        "  />\n"
    )
    source = replace_once(source, '  <State id="upsert_payload" />', transformer + '  <State id="upsert_payload" />')
    source = replace_once(source, "        <Table\n", controls + "        <Table\n")
    source = replace_once(source, '          data="{{ q_school_defaults_load.data }}"', '          data="{{ tr_school_defaults_for_day.value }}"')
    source = replace_once(source, "          clearChangesetOnSave={true}", "          clearChangesetOnSave={false}")
    source = source.replace(
        "            editable={true}",
        '            editable="{{ !js_save_school_defaults.isFetching }}"',
    )
    source = replace_once(
        source,
        '        <Button id="button1" text="Lưu">',
        '''        <Button
          id="button1"
          disabled="{{ js_save_school_defaults.isFetching }}"
          text="Lưu"
        >''',
    )
    return replace_once(
        source,
        "      </View>",
        '''        <Button
          id="btnDiscardSchoolDefaultEdits"
          disabled="{{ js_save_school_defaults.isFetching || Object.keys(tbl_school_defaults.changesetObject || {}).length === 0 }}"
          text="Bỏ thay đổi"
          styleVariant="outline"
        >
          <Event
            id="bd84ad8a"
            event="click"
            method="clearChangeset"
            params={{}}
            pluginId="tbl_school_defaults"
            type="widget"
            waitMs="0"
            waitType="debounce"
          />
        </Button>
      </View>''',
    )


def edit_positions(positions):
    def at(row, col, width, height):
        return {"container": "container2", "subcontainer": "00030",
                "row": row, "col": col, "width": width, "height": height}

    positions.update(
        selDefaultDay=at(0, 0, 4, 1.2),
        txtWeekdayDefaultHelp=at(0.2, 4, 8, 1.1),
        btnDiscardSchoolDefaultEdits=at(9.6, 7, 2, 1),
    )
    positions["tbl_school_defaults"]["row"] = 1.4
    positions["button1"]["row"] = 9.6
    return positions


def build(source, target, draft_id):
    if not re.fullmatch(r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}", draft_id) or draft_id == PRODUCTION_ID:
        raise ValueError("Supply the ID of a separate Retool draft app, never the production app ID")
    if source.resolve() == target.resolve():
        raise ValueError("An output path distinct from the baseline export is required")

    with ZipFile(source) as original:
        metadata = json.loads(original.read("metadata.json"))
        if metadata.get("pageUuid") != PRODUCTION_ID:
            raise ValueError("Expected the production OPS Admin export as the baseline")
        for key, expected in FILES.items():
            actual = hashlib.sha256(original.read(key)).hexdigest()
            if actual != expected:
                raise ValueError(f"Live source drift in {key}; review a fresh export before applying")

        metadata["pageUuid"] = draft_id
        positions = edit_positions(json.loads(original.read(POSITIONS)))
        changed = {
            "metadata.json": json.dumps(metadata, ensure_ascii=False, indent=2) + "\n",
            POSITIONS: json.dumps(positions, indent=2) + "\n",
            SCREEN: edit_screen(original.read(SCREEN).decode().replace("\r\n", "\n")),
        }
        changed.update({key: (ROOT / key).read_bytes() for key in FILES if key.startswith("lib/")})
        changed[TRANSFORMER] = (ROOT / TRANSFORMER).read_bytes()
        with ZipFile(target, "x") as updated:
            for key in original.namelist():
                updated.writestr(key, changed.pop(key) if key in changed else original.read(key))
            for key, content in changed.items():
                updated.writestr(key, content)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("baseline", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("draft_app_id")
    args = parser.parse_args()
    build(args.baseline, args.output, args.draft_app_id)
