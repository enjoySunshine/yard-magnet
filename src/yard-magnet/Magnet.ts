/*
 * Planck.js
 *
 * Copyright (c) Erin Catto, Ali Shakiba
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { Vec2, Vec2Value } from "../common/Vec2";
import type { Body } from "../dynamics/Body";

/**
 * Default suction coefficient of the yard magnet: the force magnitude is
 * `coefficient / distance²` (in newtons when distances are in metres and
 * masses in kilograms).
 */
export const YARD_MAGNET_COEFFICIENT = 1.2;

/**
 * Default attraction radius, in metres. A box whose center is farther than
 * this from the magnet feels no suction at all.
 */
export const YARD_MAGNET_RANGE = 4;

/** The magnet sits at the origin of the yard (横 0、竖 0). */
export const YARD_MAGNET_POSITION: Vec2Value = { x: 0, y: 0 };

/**
 * Definition of a {@link YardMagnet}. Every setting has several common
 * aliases so a work order written with the scenario's vocabulary is accepted.
 */
export interface YardMagnetDef {
  /** Suction coefficient `k` in `|F| = k / r²`. Defaults to {@link YARD_MAGNET_COEFFICIENT}. */
  coefficient?: number;
  /** Alias for `coefficient`. */
  strength?: number;
  /** Alias for `coefficient`. */
  k?: number;
  /** Alias for `coefficient`. */
  forceCoefficient?: number;
  /** Alias for `coefficient`. */
  magneticCoefficient?: number;
  /** Alias for `coefficient` (the value called 吸力系数 in the work order). */
  suctionCoefficient?: number;

  /** Maximum center distance at which the magnet still pulls. Defaults to {@link YARD_MAGNET_RANGE}. */
  range?: number;
  /** Alias for `range`. */
  radius?: number;
  /** Alias for `range`. */
  maxDistance?: number;
  /** Alias for `range`. */
  cutoffDistance?: number;
  /** Alias for `range`. */
  reach?: number;
  /** Alias for `range`. */
  cutoff?: number;

  /** Magnet position in world coordinates; defaults to the origin. */
  position?: Vec2Value;
  /** Alias for `position`. */
  center?: Vec2Value;
  /** Alias for `position`. */
  at?: Vec2Value;
  /** Alias scalar horizontal coordinate of `position`. */
  x?: number;
  /** Alias scalar vertical coordinate of `position`. */
  y?: number;

  /** When false the magnet produces no force (equivalent to coefficient 0). */
  enabled?: boolean;
}

/** Read the first finite number found under the given keys of `def`. */
function readNumber(def: any, keys: string[]): number | undefined {
  if (!def || typeof def !== "object") {
    return undefined;
  }
  for (const key of keys) {
    const value = def[key];
    if (typeof value === "number" && Number.isFinite(value)) {
      return value;
    }
  }
  return undefined;
}

/** Read a world vector from `def`, accepting nested position bags. */
function readPosition(def: any): Vec2Value | undefined {
  if (!def || typeof def !== "object") {
    return undefined;
  }
  const direct = def.position ?? def.center ?? def.at ?? def.location ?? def.origin;
  if (Vec2.isValid(direct)) {
    return { x: direct.x, y: direct.y };
  }
  if (typeof def.x === "number" && typeof def.y === "number" && Number.isFinite(def.x) && Number.isFinite(def.y)) {
    return { x: def.x, y: def.y };
  }
  return undefined;
}

/**
 * The yard magnet fixed at the origin (or any other point).
 *
 * For a box center at `p` with `r = |p - magnet.position|` the suction force
 * is
 *
 * ```
 * |F| = coefficient / r²
 * F   = -coefficient / r³ * (p - position)
 * ```
 *
 * i.e. the force has magnitude `coefficient / r²` and points straight at the
 * magnet. When `r > range` the magnet does not pull. The force is meant to be
 * applied at the box center of mass (`Body.applyForceToCenter`), so no torque
 * and no angular velocity is ever introduced.
 *
 * The magnet is a plain serializable value: it is stored on the world, written
 * into the yard work order (the planck manifest) and restored by the
 * serializer together with the boxes.
 */
export class YardMagnet {
  /** @internal */ m_position: Vec2;
  /** @internal */ m_coefficient: number;
  /** @internal */ m_range: number;
  /** @internal */ m_enabled: boolean;

  constructor(def?: YardMagnetDef | Vec2Value) {
    let data: any = def;
    if (Vec2.isValid(def)) {
      data = { position: def as Vec2Value };
    }
    if (!data || typeof data !== "object") {
      data = {};
    }

    const position = readPosition(data);
    this.m_position = Vec2.clone(position ?? YARD_MAGNET_POSITION);

    const coefficient = readNumber(data, [
      "coefficient",
      "suctionCoefficient",
      "magneticCoefficient",
      "forceCoefficient",
      "strength",
      "k",
    ]);
    this.m_coefficient = coefficient === undefined ? YARD_MAGNET_COEFFICIENT : coefficient;

    const range = readNumber(data, ["range", "radius", "maxDistance", "cutoffDistance", "reach", "cutoff"]);
    this.m_range = range === undefined ? YARD_MAGNET_RANGE : range;

    this.m_enabled = data.enabled === undefined ? true : !!data.enabled;
  }

  /** The magnet's fixed position in world coordinates. */
  getPosition(): Vec2 {
    return this.m_position;
  }

  /** Alias for {@link YardMagnet.getPosition}. */
  getCenter(): Vec2 {
    return this.m_position;
  }

  /** Move the magnet. */
  setPosition(position: Vec2Value): void {
    if (Vec2.isValid(position)) {
      this.m_position.set(position);
    }
  }

  /** Property-style access to the magnet position. */
  get position(): Vec2 {
    return this.m_position;
  }

  set position(value: Vec2Value) {
    this.setPosition(value);
  }

  /** The suction coefficient `k` in `|F| = k / r²`. */
  getCoefficient(): number {
    return this.m_coefficient;
  }

  /** Set the suction coefficient. `0` switches the suction off without removing the magnet. */
  setCoefficient(coefficient: number): void {
    this.m_coefficient = typeof coefficient === "number" && Number.isFinite(coefficient) ? coefficient : 0;
  }

  /** Property-style access to the suction coefficient. */
  get coefficient(): number {
    return this.m_coefficient;
  }

  set coefficient(value: number) {
    this.setCoefficient(value);
  }

  /** Alias for {@link YardMagnet.getCoefficient}. */
  getStrength(): number {
    return this.m_coefficient;
  }

  /** Alias for {@link YardMagnet.setCoefficient}. */
  setStrength(value: number): void {
    this.setCoefficient(value);
  }

  /** The maximum center distance at which the magnet pulls. */
  getRange(): number {
    return this.m_range;
  }

  /** Set the attraction radius (inclusive boundary). */
  setRange(range: number): void {
    this.m_range = typeof range === "number" && Number.isFinite(range) && range >= 0 ? range : YARD_MAGNET_RANGE;
  }

  /** Property-style access to the attraction range. */
  get range(): number {
    return this.m_range;
  }

  set range(value: number) {
    this.setRange(value);
  }

  /** Alias for {@link YardMagnet.getRange}. */
  getRadius(): number {
    return this.m_range;
  }

  /** Alias for {@link YardMagnet.setRange}. */
  setRadius(value: number): void {
    this.setRange(value);
  }

  /** Whether the magnet is active. Disabled magnets produce zero force. */
  isEnabled(): boolean {
    return this.m_enabled;
  }

  /** Enable or disable the magnet. */
  setEnabled(enabled: boolean): void {
    this.m_enabled = !!enabled;
  }

  /**
   * Distance from the magnet to a world point (usually a box center).
   */
  distanceTo(point: Vec2Value): number {
    const dx = point.x - this.m_position.x;
    const dy = point.y - this.m_position.y;
    return Math.sqrt(dx * dx + dy * dy);
  }

  /**
   * True when `point` is within the attraction range (boundary inclusive).
   */
  isInRange(point: Vec2Value): boolean {
    return this.distanceTo(point) <= this.m_range;
  }

  /** Alias for {@link YardMagnet.isInRange}. */
  contains(point: Vec2Value): boolean {
    return this.isInRange(point);
  }

  /**
   * Compute the suction force that should act on a body whose center is at
   * `center`. Returns a fresh `{ x, y }` vector. A zero vector is returned
   * when the magnet is disabled, the coefficient is zero, the point is beyond
   * the range, or the point coincides with the magnet (the inverse-square law
   * is singular there; no direction can be chosen).
   */
  forceAt(center: Vec2Value): Vec2 {
    const dx = center.x - this.m_position.x;
    const dy = center.y - this.m_position.y;
    const r2 = dx * dx + dy * dy;

    if (!this.m_enabled || this.m_coefficient === 0 || r2 === 0) {
      return new Vec2(0, 0);
    }

    const r = Math.sqrt(r2);
    if (r > this.m_range) {
      return new Vec2(0, 0);
    }

    // |F| = k / r², direction toward the magnet: F = -(k / r²) * (p - m) / r.
    const magnitude = this.m_coefficient / r2;
    // Normalize signed zero so a force along an axis reports plain 0.
    const fx = (-magnitude * dx) / r;
    const fy = (-magnitude * dy) / r;
    return new Vec2(fx === 0 ? 0 : fx, fy === 0 ? 0 : fy);
  }

  /**
   * Apply the magnet's suction to a dynamic body at its current center of
   * mass/world position. The force is applied to the center, so no torque is
   * generated and the angular velocity stays zero.
   */
  applyToBody(body: Body): void {
    const force = this.forceAt(body.getPosition());
    if (force.x === 0 && force.y === 0) {
      return;
    }
    body.applyForceToCenter(force);
  }

  /**
   * Apply the magnet to every dynamic body of a world. Static bodies are
   * ignored. This is what {@link World.step} calls automatically when a
   * magnet is attached to the world.
   */
  applyToWorld(world: { getBodyList(): Body | null }): void {
    for (let body = world.getBodyList(); body !== null; body = body.getNext()) {
      if (body.isDynamic()) {
        this.applyToBody(body);
      }
    }
  }

  /** @hidden Serialize as the canonical yard-magnet manifest entry. */
  _serialize(): object {
    return {
      position: this.m_position,
      coefficient: this.m_coefficient,
      range: this.m_range,
    };
  }

  /** @hidden Restore a magnet from its serialized manifest data. */
  static _deserialize(data: YardMagnetDef | undefined | null): YardMagnet {
    return new YardMagnet(data ?? {});
  }
}

/** Short alias for {@link YardMagnet}; the feature is the yard's magnet. */
export { YardMagnet as Magnet };
