/*
 * Planck.js
 *
 * Copyright (c) Erin Catto, Ali Shakiba
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { World } from "../dynamics/World";
import type { Body } from "../dynamics/Body";
import { BoxShape } from "../collision/shape/BoxShape";
import { Vec2 } from "../common/Vec2";
import { Serializer } from "../serializer/index";
import type { SerializedType } from "../serializer/index";
import { YardMagnet, YardMagnetDef, YARD_MAGNET_COEFFICIENT, YARD_MAGNET_RANGE, YARD_MAGNET_POSITION } from "./Magnet";

/** Beat length used when the task defines a beat as 1/60 of a second. */
export const YARD_BEAT_DT = 1 / 60;

/** All four yard crates are 0.6 x 0.4 boxes: half width 0.3, half height 0.2. */
export const YARD_BOX_HALF_WIDTH = 0.3;
export const YARD_BOX_HALF_HEIGHT = 0.2;

/** Every crate has friction 0 (and there is no ground in the yard). */
export const YARD_BOX_FRICTION = 0;

/** Description of one of the four standard yard crates. */
export interface YardBoxSpec {
  /** Scenario order, 0..3 (第一只 … 第四只). */
  index: number;
  /** Stable scenario name; never attached as a body/user note. */
  name: string;
  /** Initial horizontal coordinate (横). */
  x: number;
  /** Initial vertical coordinate (竖). */
  y: number;
  /** Fixture density: area 0.24, so density 1 -> mass 0.24 and density 4 -> mass 0.96. */
  density: number;
  /** Expected mass, kept for the work-order checks. */
  mass: number;
  halfWidth: number;
  halfHeight: number;
  friction: number;
}

/**
 * The four crates of the yard-magnet ticket, in the order given by the task:
 *
 * 1. center (2, 0), density 1, mass 0.24
 * 2. center (3, 0), density 4, mass 0.96
 * 3. center (0, 2.5), density 1, mass 0.24
 * 4. center (6, 0), density 1, mass 0.24 — beyond the range 4, stays put
 */
export const YARD_BOX_SPECS: YardBoxSpec[] = [
  {
    index: 0,
    name: "crate-1",
    x: 2,
    y: 0,
    density: 1,
    mass: 0.24,
    halfWidth: YARD_BOX_HALF_WIDTH,
    halfHeight: YARD_BOX_HALF_HEIGHT,
    friction: YARD_BOX_FRICTION,
  },
  {
    index: 1,
    name: "crate-2",
    x: 3,
    y: 0,
    density: 4,
    mass: 0.96,
    halfWidth: YARD_BOX_HALF_WIDTH,
    halfHeight: YARD_BOX_HALF_HEIGHT,
    friction: YARD_BOX_FRICTION,
  },
  {
    index: 2,
    name: "crate-3",
    x: 0,
    y: 2.5,
    density: 1,
    mass: 0.24,
    halfWidth: YARD_BOX_HALF_WIDTH,
    halfHeight: YARD_BOX_HALF_HEIGHT,
    friction: YARD_BOX_FRICTION,
  },
  {
    index: 3,
    name: "crate-4",
    x: 6,
    y: 0,
    density: 1,
    mass: 0.24,
    halfWidth: YARD_BOX_HALF_WIDTH,
    halfHeight: YARD_BOX_HALF_HEIGHT,
    friction: YARD_BOX_FRICTION,
  },
];

/** A created crate: its immutable spec plus the live planck body. */
export interface YardBoxHandle {
  spec: YardBoxSpec;
  body: Body;
}

/** The live yard: a zero-gravity world, the origin magnet and four crates. */
export interface YardScene {
  world: World;
  magnet: YardMagnet;
  /** Crates in scenario order (第一只 … 第四只). */
  boxes: YardBoxHandle[];
  /** Beat length used by {@link stepYard} when no dt is given. */
  dt: number;
  /** Number of beats advanced through {@link stepYard}. */
  beat: number;
}

/** Options for {@link createYardScene}. Everything defaults to the ticket. */
export interface YardSceneOptions {
  /** Magnet coefficient override (use 0 for the "no suction" check). */
  coefficient?: number;
  /** Magnet range override (defaults to 4). */
  range?: number;
  /** Magnet position override (defaults to the origin). */
  position?: { x: number; y: number };
  /** Beat length stored on the scene (defaults to 1/60). */
  dt?: number;
  /** Override the four crate specs (tests may build variants). */
  boxes?: YardBoxSpec[];
  /** Extra World definition fields (gravity is forced to zero unless given). */
  worldDef?: Record<string, unknown>;
}

/**
 * Build the yard exactly as the work order describes: the field does not
 * fall (both accelerations are 0), the magnet is at (0, 0) with coefficient
 * 1.2 and range 4, and the four dynamic crates are 0.3 x 0.2 half-extent
 * boxes with friction 0 and the given densities.
 *
 * The magnet is attached to the world, so every `world.step(dt)` applies the
 * suction once at the start of the step through the center of each crate;
 * angular velocity stays zero.
 */
export function createYardScene(options: YardSceneOptions = {}): YardScene {
  const dt = options.dt ?? YARD_BEAT_DT;

  const world = new World({
    gravity: { x: 0, y: 0 },
    ...(options.worldDef as object),
  } as any);

  const magnetDef: YardMagnetDef = {
    position: options.position ?? YARD_MAGNET_POSITION,
    coefficient: options.coefficient ?? YARD_MAGNET_COEFFICIENT,
    range: options.range ?? YARD_MAGNET_RANGE,
  };
  const magnet = world.createMagnet(magnetDef);

  const specs = options.boxes ?? YARD_BOX_SPECS;
  const boxes: YardBoxHandle[] = specs.map((spec) => {
    const body = world.createBody({
      type: "dynamic",
      position: new Vec2(spec.x, spec.y),
    });
    body.createFixture({
      shape: new BoxShape(spec.halfWidth, spec.halfHeight),
      density: spec.density,
      friction: spec.friction,
    });
    // The ticket explicitly carries no remarks/notes on the crates: leave
    // body and fixture userData untouched (null).
    return { spec, body };
  });

  return { world, magnet, boxes, dt, beat: 0 };
}

/**
 * Advance the yard by one beat. The world's own step integrates the magnet
 * forces (attached magnet) with the given beat length. Per-second suction is
 * independent of the beat length; only the distance covered in this beat
 * scales with `dt`.
 */
export function stepYard(scene: YardScene, dt: number = scene.dt): void {
  scene.world.step(dt);
  scene.beat += 1;
}

/** Advance the yard by `beats` beats of length `dt` (default scene dt). */
export function runYardBeats(scene: YardScene, beats: number, dt: number = scene.dt): void {
  for (let i = 0; i < beats; i += 1) {
    stepYard(scene, dt);
  }
}

/** Snapshot of one crate's motion state at the current beat. */
export interface YardBoxState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  angularVelocity: number;
  mass: number;
}

/** Read the current state of a crate handle or body. */
export function readYardState(handleOrBody: YardBoxHandle | Body): YardBoxState {
  const body: Body = "body" in handleOrBody ? handleOrBody.body : handleOrBody;
  const position = body.getPosition();
  const velocity = body.getLinearVelocity();
  return {
    x: position.x,
    y: position.y,
    vx: velocity.x,
    vy: velocity.y,
    angularVelocity: body.getAngularVelocity(),
    mass: body.getMass(),
  };
}

/** Read all four crate states in scenario order. */
export function readYardStates(scene: YardScene): YardBoxState[] {
  return scene.boxes.map((box) => readYardState(box));
}

/**
 * A yard work order is the planck manifest (the array produced by
 * {@link Serializer.toJson}): entry 0 is the yard/World with its `magnet`,
 * followed by the crate bodies, fixtures, shapes and joints as references.
 * It is plain JSON and is accepted by the repository's schema check.
 */
export type YardWorkOrder = SerializedType;

/**
 * Write the yard and its four crates — including the magnet — into a work
 * order (the serializable manifest). The crates carry no notes.
 */
export function writeYardWorkOrder(scene: YardScene): YardWorkOrder {
  return Serializer.toJson(scene.world);
}

/** Write the work order as a JSON text string (e.g. for a ticket file). */
export function writeYardWorkOrderText(scene: YardScene): string {
  return JSON.stringify(writeYardWorkOrder(scene));
}

/**
 * Open a work order (manifest array or JSON text) and rebuild the yard.
 * The magnet configuration and every crate position/velocity/mass are restored
 * by the serializer, so continuing to step the returned scene reproduces the
 * run that was saved.
 */
export function openYardWorkOrder(workOrder: YardWorkOrder | string): YardScene {
  const json = (typeof workOrder === "string" ? JSON.parse(workOrder) : workOrder) as SerializedType;
  const world = Serializer.fromJson(json);

  const magnet = world.getMagnet() ?? world.createMagnet({});

  // The linked body list is head-inserted at creation and the deserializer
  // restores the same list order, so the dynamic bodies walk as
  // [crate-4, crate-3, crate-2, crate-1]. Map them back to scenario order.
  const listed: Body[] = [];
  for (let body = world.getBodyList(); body !== null; body = body.getNext()) {
    listed.push(body);
  }
  const dynamic = listed.filter((body) => body.isDynamic());

  const specs = YARD_BOX_SPECS;
  const boxes: YardBoxHandle[] = specs.map((spec, index) => {
    const body = dynamic[dynamic.length - 1 - index];
    if (!body) {
      throw new Error(`yard work order is missing crate ${spec.name} (index ${index})`);
    }
    return { spec, body };
  });

  return { world, magnet, boxes, dt: YARD_BEAT_DT, beat: 0 };
}

/** Alias for {@link createYardScene} spelled with the feature name. */
export const createYardMagnetScene: typeof createYardScene = createYardScene;

/** Alias for {@link writeYardWorkOrder} ("write the ticket"). */
export const saveYardWorkOrder: typeof writeYardWorkOrder = writeYardWorkOrder;

/** Alias for {@link openYardWorkOrder} ("open the ticket"). */
export const loadYardWorkOrder: typeof openYardWorkOrder = openYardWorkOrder;

/** Alias for {@link YardScene}. */
export type YardMagnetScene = YardScene;
