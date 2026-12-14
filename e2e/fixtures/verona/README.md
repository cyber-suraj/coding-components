# Verona Schemer 4.0.0 contract fixtures

These are local, unchanged schema snapshots for browser message validation:

- `schemer-4.0.0.json` contains the complete [IQB Schemer API 4.0.0](https://github.com/iqb-specifications/plugin-schemer/blob/7e0b6579c3df9e1cf37dafe2b73983e66d04f99e/schemerapi.yaml) converted to JSON.
- `plugin-metadata-3.1.json` contains the [plugin metadata schema](https://github.com/iqb-specifications/plugin-metadata/blob/533c1d9cd4045feaadd9c4acf370cb956ac95775/plugin-metadata.schema.json).
- `variable-info-1.3.json` checks legacy payloads against [Variable Info 1.3](https://github.com/verona-interfaces/variable-info/blob/3a9519162642afc9dee0de2d10ee39e24e12200c/variable-info.schema.json).
- `variable-info-2.1.json` is the unchanged IQB JSON Schema from
  [Variable Info 2.1](https://github.com/iqb-specifications/variable-info/blob/2072eb58c56dfa3869e00e2990e53cd354cc386b/variable-info.schema.json).

These sources are published under CC0-1.0. The original external variable-schema
URL is registered with Ajv locally, so the tests do not fetch schemas at runtime.
The `date-time` format is validated by `ajv-formats`. The API's `byte` annotation
is accepted as a serialized string, matching its plain XML example and the
Studio protocol's JSON strings; it is not treated as a base64 requirement.

`studio-start-command.json` contains synthetic unit data serialized by the real
Studio `UnitSchemerComponent.postStore` method at
[`5dad1592`](https://github.com/iqb-berlin/studio-lite/blob/5dad15920d9f894dd13012b2d66c1f84ab73c9a4/apps/frontend/src/app/modules/workspace/components/unit-schemer/unit-schemer.component.ts).
It includes Studio's `role`, `definitionReportPolicy` and `sharedParameters`
extensions. No real unit data or credentials are included.

The tests exercise the existing Studio exchange: ready notification, a start
with variables/role/scheme, edits returned under the same session, later unit
updates and read-only roles. They also check the API's optional start fields and
the rule that missing or empty session IDs must not be processed. Packed-HTML
runs additionally check the metadata actually delivered to the host.

Packed tests load the HTML through `srcdoc`, validate its decoded metadata and
exercise an opaque sandbox origin. The 2.1 cases check the complete start
message. Legacy compatibility cases validate the equivalent 2.1 message and
deliver the original data to the plugin.
