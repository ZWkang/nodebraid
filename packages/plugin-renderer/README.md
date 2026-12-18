# @nodebraid/plugin-renderer

> Documentation: [English](https://zwkang.github.io/nodebraid/en/modules/plugin-renderer) · [简体中文](https://zwkang.github.io/nodebraid/modules/plugin-renderer)

Runtime integration for NodeBraid Renderer Providers.

The package owns one Renderer Instance per Activation, synchronizes Kernel and
Session updates, exposes a narrow Renderer Service (input subscription, hit
testing, pointer capture, focus, validated semantic `setCursor`, and read-only
overlay/projection consumers `getProjectionSnapshot`, `subscribeProjection`,
`resolveOverlayGeometry`) to Interaction Plugins and overlay consumers, and
binds input and projection listener Fault reporting and cleanup to Plugin Host
lifecycle.

One exclusive Interaction Projection Binding connects transient Interaction
state without exposing Document or Session update authority. Internal sync
failures receive one full reset-plus-Session recovery attempt. If that recovery
also fails, the Activation enters terminal `SYNC_FAILED`, stops Input and
Projection forwarding, and rejects further queries or interaction controls until
dependencies create a fresh Activation.
