export type EdgeRoutingStrategy = 'straight' | 'orthogonal' | 'bezier' | 'orthogonal-avoid';

export interface EdgeRoutePoint {
  readonly x: number;
  readonly y: number;
}

export interface EdgeRouteNormal {
  readonly x: number;
  readonly y: number;
}

export interface EdgeRouteBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface EdgeRouteObstacle {
  readonly id?: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface EdgeRouteLineSegment {
  readonly kind: 'line';
  readonly start: EdgeRoutePoint;
  readonly end: EdgeRoutePoint;
}

export interface EdgeRouteCubicSegment {
  readonly kind: 'cubic';
  readonly start: EdgeRoutePoint;
  readonly control1: EdgeRoutePoint;
  readonly control2: EdgeRoutePoint;
  readonly end: EdgeRoutePoint;
}

export type EdgeRouteSegment = EdgeRouteLineSegment | EdgeRouteCubicSegment;

export interface EdgeRouteArrow {
  readonly tip: EdgeRoutePoint;
  readonly left: EdgeRoutePoint;
  readonly right: EdgeRoutePoint;
}

export interface EdgeRouteParallelLane {
  readonly index: number;
  readonly count: number;
  readonly spacing?: number;
}

export interface EdgeRouteInput {
  readonly strategy: EdgeRoutingStrategy;
  readonly source: EdgeRoutePoint;
  readonly target: EdgeRoutePoint;
  readonly sourceNormal?: EdgeRouteNormal;
  readonly targetNormal?: EdgeRouteNormal;
  readonly sourceBounds?: EdgeRouteBounds;
  readonly targetBounds?: EdgeRouteBounds;
  readonly waypoints?: readonly EdgeRoutePoint[];
  readonly obstacles?: readonly EdgeRouteObstacle[];
  readonly parallel?: EdgeRouteParallelLane;
  readonly isSelfLoop?: boolean;
  readonly stubLength?: number;
  readonly obstaclePadding?: number;
  readonly handleInset?: number;
  readonly arrowLength?: number;
  readonly arrowHalfWidth?: number;
}

export interface EdgeRouteResult {
  readonly strategy: EdgeRoutingStrategy;
  readonly segments: readonly EdgeRouteSegment[];
  readonly arrow: EdgeRouteArrow;
  readonly sourceHandle: EdgeRoutePoint;
  readonly targetHandle: EdgeRoutePoint;
  readonly labelPoint: EdgeRoutePoint;
  readonly bounds: EdgeRouteBounds;
}
