---
title: '@nodebraid/edge-routing'
description: Zero-dependency, renderer-agnostic deterministic edge routing, waypoint constraints, self-loops, and shared hit-distance geometry.
---

# `@nodebraid/edge-routing`

`@nodebraid/edge-routing` is a side-effect-free pure algorithm package with zero runtime or DOM dependencies, also re-exported through [`@nodebraid/core`](/en/modules/core). It provides deterministic edge routing and hit-distance geometry for any rendering backend (SVG, Canvas 2D, WebGL, etc.).

::: warning Package is not publicly released
This name identifies the current source module boundary; it does not mean the package can be installed from npm. Follow the [Quick Start](/en/guide/quick-start) to verify it from source.
:::

## The problem it solves

In complex diagrams, fixed lines or simple curves easily cross over nodes and cannot express self-loops or user-adjusted waypoints cleanly. `@nodebraid/edge-routing` centralizes path generation and geometric hit distance in one pure layer:

- Supports `'straight' | 'orthogonal' | 'bezier' | 'orthogonal-avoid'` routing strategies;
- Supports port exit normals (`sourceNormal` / `targetNormal`), waypoint-constrained routing (`waypoints`), parallel lane separation (`parallel`), and self-loop routing (`isSelfLoop`);
- Produces one frozen `EdgeRouteResult` containing `segments`, `arrow`, `sourceHandle`, `targetHandle`, `labelPoint`, and `bounds` shared by rendering and hit testing;
- Provides `distanceToEdgeRoute()` for exact point-to-route and arrow-triangle distance, plus pure string helpers `formatEdgeRouteSvgPath()` and `formatEdgeRouteArrowSvgPath()`.

## Public entry points

| Category | Public entry points                                                                                                                                                                                    |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Routing  | `routeEdge`, `EdgeRoutingStrategy`, `EdgeRouteInput`, `EdgeRouteResult`, `EdgeRouteSegment`, `EdgeRouteLineSegment`, `EdgeRouteCubicSegment`                                                           |
| Geometry | `distanceToEdgeRoute`, `formatEdgeRouteSvgPath`, `formatEdgeRouteArrowSvgPath`, `EdgeRoutePoint`, `EdgeRouteNormal`, `EdgeRouteBounds`, `EdgeRouteObstacle`, `EdgeRouteArrow`, `EdgeRouteParallelLane` |
| Errors   | `EdgeRoutingError`, `EdgeRoutingErrorCode`                                                                                                                                                             |

## Dependencies and boundaries

- Zero dependencies on Runtime, Plugin Host, DOM, or any rendering backend.
- Pure and fully deterministic: identical inputs always produce identical geometry without randomness or hidden state.
- Rejects malformed inputs with `EdgeRoutingError('INVALID_ROUTE_INPUT')` and non-finite geometry with `EdgeRoutingError('NON_FINITE_ROUTE')`.
