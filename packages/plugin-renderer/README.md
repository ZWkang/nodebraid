# @nodebraid/plugin-renderer

> Documentation: [English](https://zwkang.github.io/nodebraid/en/modules/plugin-renderer) · [简体中文](https://zwkang.github.io/nodebraid/modules/plugin-renderer)

Runtime integration for NodeBraid Renderer Providers.

The package owns one Renderer Instance per Activation, synchronizes Kernel and
Session updates, exposes a narrow Renderer Service (input subscription, hit
testing, pointer capture, focus, validated semantic `setCursor`, read-only
overlay/projection consumers `getProjectionSnapshot`, `subscribeProjection`,
`resolveOverlayGeometry`, and multi-contributor runtime decoration channels
`registerDecorationLayer`, `getDecorationSnapshot`, `subscribeDecorations`) to
Interaction Plugins, overlay consumers, and runtime status contributors, and
binds input, projection, and decoration listener Fault reporting and cleanup to
Plugin Host lifecycle.

One exclusive Interaction Projection Binding connects transient Interaction
state without exposing Document or Session update authority. Independent runtime
Decoration layers (`DecorationLayerBinding`) coexist without touching Document,
History, Session, or `InteractionProjection`, validate inputs synchronously with
`RendererPluginError('INVALID_DECORATION', ...)`, and clean up automatically on
Activation disposal. Internal sync failures receive one full
reset-plus-Session-plus-Decoration recovery attempt. If that recovery also
fails, the Activation enters terminal `SYNC_FAILED`, stops Input and Projection
forwarding, and rejects further queries or interaction controls until
dependencies create a fresh Activation.
