# @nodebraid/interaction-api

> Documentation: [English](https://zwkang.github.io/nodebraid/en/modules/interaction-api) · [简体中文](https://zwkang.github.io/nodebraid/modules/interaction-api)

Backend-neutral Interaction Projection value contracts for NodeBraid.

The package owns immutable Node Drag, Node Resize, Edge Waypoint Drag, Viewport Pan, Box Selection, and Connection Preview candidate values without
depending on Renderer, Plugin Host, DOM, or a concrete Provider. Runtime
gesture ownership remains in `@nodebraid/plugin-interaction`.

`createWorldRect` constructs a frozen direction-independent World Rect from two
World Points, including horizontal or vertical zero-area rectangles.

## License

[MIT](./LICENSE)
