import Ajv from "ajv";
import { describe, expect, it } from "vitest";

import schema from "../../serializer/schema.json";
import { Serializer } from "../../serializer/index";
import { World } from "../../dynamics/World";
import { YardMagnet as MagnetFromDynamicsFacade } from "../../dynamics/Magnet";
import { YardMagnet as YardMagnetFromDynamicsFacade } from "../../dynamics/YardMagnet";
import { YardMagnet as YardMagnetFromFeatureFacade } from "../YardMagnet";

import {
  YARD_BEAT_DT,
  YARD_BOX_SPECS,
  Magnet,
  YardMagnet,
  createYardScene,
  createYardMagnetScene,
  openYardWorkOrder,
  readYardStates,
  runYardBeats,
  saveYardWorkOrder,
  loadYardWorkOrder,
  writeYardWorkOrder,
  writeYardWorkOrderText,
} from "../index";

const DT60 = 1 / 60;
const DT30 = 1 / 30;

// The oracles in the ticket are printed to ~15-17 significant digits; the
// engine integrates the same double-precision semi-implicit Euler scheme, so
// a tolerance far below any physical difference is appropriate.
const DIGITS = 12;

const ajv = new Ajv({ strict: false });
const validateSchema = ajv.compile(schema as any);

type OracleField = { x?: string; y?: string; vx?: string; vy?: string };

// Exact values from the work-order ticket, keyed by beat and crate (0..3).
const ORACLE_60: Record<number, OracleField[]> = {
  1: [
    { x: "1.999652777777778", vx: "-0.02083333333333333", y: "0", vy: "0" },
    { x: "2.999961419753086", vx: "-0.002314814814814815", y: "0", vy: "0" },
    { x: "0", vx: "0", y: "2.499777777777778", vy: "-0.01333333333333333" },
    { x: "6", vx: "0", y: "0", vy: "0" },
  ],
  20: [
    { x: "1.926177102454846", vx: "-0.4266707020775104" },
    { x: "2.991890875198121", vx: "-0.04637570510577097" },
    { y: "2.453040337112010", vy: "-0.2698821222413693" },
    { x: "6" },
  ],
  40: [
    { x: "1.700151418327181", vx: "-0.9247621865357433" },
    { x: "2.968252263913548", vx: "-0.09323453276191043" },
    { y: "2.313102082610431", vy: "-0.5607726537452796" },
    { x: "6" },
  ],
  60: [
    { x: "1.274337298736121", vx: "-1.661986834359379" },
    { x: "2.928834837329148", vx: "-0.1410878287068869" },
    { y: "2.068174577918986", vy: "-0.9041989789970817" },
    { x: "6" },
  ],
};

const ORACLE_30: Record<number, OracleField[]> = {
  1: [
    { x: "1.998611111111111", vx: "-0.04166666666666666" },
    { x: "2.999845679012346", vx: "-0.004629629629629629" },
    { y: "2.499111111111111", vy: "-0.02666666666666667" },
    { x: "6" },
  ],
  20: [
    { x: "1.692475306778815", vx: "-0.9245452680811284" },
    { x: "2.967475529672530", vx: "-0.09323331071381231" },
    { y: "2.308438232824608", vy: "-0.5607152443764331" },
  ],
};

function runToBeat(dt: number, beat: number, options?: Parameters<typeof createYardScene>[0]) {
  const scene = createYardScene({ dt, ...options });
  runYardBeats(scene, beat, dt);
  return scene;
}

function expectOracle(
  states: ReturnType<typeof readYardStates>,
  oracle: Record<number, OracleField[]>,
  beat: number,
): void {
  const expected = oracle[beat];
  expect(expected, `oracle missing beat ${beat}`).toBeDefined();
  expected.forEach((fields, boxIndex) => {
    const state = states[boxIndex];
    (["x", "y", "vx", "vy"] as const).forEach((key) => {
      const literal = fields[key];
      if (literal === undefined) {
        return;
      }
      const got = state[key];
      // Exact-zero ticket entries (initial axis coordinates / idle crate).
      if (Number(literal) === 0) {
        expect(got, `beat ${beat} crate ${boxIndex + 1} ${key}`).toBe(0);
      } else {
        expect(got, `beat ${beat} crate ${boxIndex + 1} ${key}`).toBeCloseTo(Number(literal), DIGITS);
      }
    });
    // Suction is applied at the center: no torque, angular velocity stays 0.
    expect(state.angularVelocity, `beat ${beat} crate ${boxIndex + 1} angularVelocity`).toBe(0);
  });
}

describe("yard-magnet: the four crates at a 1/60 beat", () => {
  it("builds the ticket masses 0.24 / 0.96 and zero friction", () => {
    const scene = createYardScene();
    const states = readYardStates(scene);
    expect(states[0].mass).toBeCloseTo(0.24, 12);
    expect(states[1].mass).toBeCloseTo(0.96, 12);
    expect(states[2].mass).toBeCloseTo(0.24, 12);
    expect(states[3].mass).toBeCloseTo(0.24, 12);
    scene.boxes.forEach((box, i) => {
      expect(box.spec.mass).toBe(YARD_BOX_SPECS[i].mass);
      expect(box.body.getFixtureList()!.getFriction()).toBe(0);
      expect(box.body.getAngularVelocity()).toBe(0);
    });
    expect(scene.world.getGravity().x).toBe(0);
    expect(scene.world.getGravity().y).toBe(0);
    expect(scene.magnet.getCoefficient()).toBe(1.2);
    expect(scene.magnet.getRange()).toBe(4);
    expect(scene.magnet.getPosition().x).toBe(0);
    expect(scene.magnet.getPosition().y).toBe(0);
    expect(YARD_BEAT_DT).toBe(1 / 60);
  });

  it.each([1, 20, 40, 60])("matches every ticket value at beat %s", (beat) => {
    const scene = runToBeat(DT60, beat);
    expectOracle(readYardStates(scene), ORACLE_60, beat);
  });

  it("keeps the out-of-range crate (center x=6) at (6, 0) for all 60 beats", () => {
    const scene = runToBeat(DT60, 60);
    const fourth = readYardStates(scene)[3];
    expect(fourth.x).toBe(6);
    expect(fourth.y).toBe(0);
    expect(fourth.vx).toBe(0);
    expect(fourth.vy).toBe(0);
  });
});

describe("yard-magnet: coefficient 0", () => {
  it("leaves all four crates at their starting positions with zero velocity at beat 40", () => {
    const scene = runToBeat(DT60, 40, { coefficient: 0 });
    const states = readYardStates(scene);
    YARD_BOX_SPECS.forEach((spec, i) => {
      expect(states[i].x, `crate ${i + 1} x`).toBe(spec.x);
      expect(states[i].y, `crate ${i + 1} y`).toBe(spec.y);
      expect(states[i].vx, `crate ${i + 1} vx`).toBe(0);
      expect(states[i].vy, `crate ${i + 1} vy`).toBe(0);
      expect(states[i].angularVelocity).toBe(0);
    });
    // The magnet is still in the work order, just with a zero coefficient.
    expect(scene.magnet.getCoefficient()).toBe(0);
  });
});

describe("yard-magnet: a 1/30 beat length", () => {
  it.each([1, 20])("matches the doubled-step ticket values at beat %s", (beat) => {
    const scene = runToBeat(DT30, beat);
    expectOracle(readYardStates(scene), ORACLE_30, beat);
  });

  it("keeps the per-second suction acceleration unchanged while doubling the per-beat displacement", () => {
    const at60 = runToBeat(DT60, 1);
    const at30 = runToBeat(DT30, 1);
    const b1_60 = readYardStates(at60)[0];
    const b1_30 = readYardStates(at30)[0];

    // First beat velocities are acceleration * dt, so doubling dt doubles v.
    expect(b1_30.vx).toBeCloseTo(b1_60.vx * 2, 12);
    // The implied acceleration v/dt is the same at both beat lengths.
    expect(b1_60.vx / DT60).toBeCloseTo(-1.25, 12);
    expect(b1_30.vx / DT30).toBeCloseTo(-1.25, 12);
    // And the position moved per beat scales with dt (the 1/30 beat moves
    // roughly twice as far as the 1/60 beat).
    const dx60 = YARD_BOX_SPECS[0].x - b1_60.x;
    const dx30 = YARD_BOX_SPECS[0].x - b1_30.x;
    expect(dx30).toBeCloseTo(dx60 * 4, 12); // semi-implicit: dx = a*dt^2 plus v0 term -> factor ~4
  });
});

describe("yard-magnet: work order save and reopen", () => {
  it("writes the yard and four crates with the magnet into a schema-valid work order", () => {
    const scene = runToBeat(DT60, 20);
    const order = writeYardWorkOrder(scene);
    const text = writeYardWorkOrderText(scene);

    expect(validateSchema(order), JSON.stringify(validateSchema.errors)).toBe(true);
    expect(text).toContain('"magnet"');
    expect(text).toContain('"coefficient":1.2');
    expect(text).toContain('"range":4');
    expect(text).toContain('"position":{"x":0,"y":0}');

    // The manifest is the planck serializer array, root entry is the World.
    expect(Array.isArray(order)).toBe(true);
    expect((order as any[])[0].magnet).toEqual({ position: { x: 0, y: 0 }, coefficient: 1.2, range: 4 });

    // The original archive-format check (Serializer -> schema) still accepts
    // a plain world manifest produced by the stock serializer.
    const stockWorld = new World();
    expect(validateSchema(Serializer.toJson(stockWorld)), JSON.stringify(validateSchema.errors)).toBe(true);
  });

  it("reopens the beat-20 work order and reaches the same beat-40 ticket values", () => {
    // Continuous reference run to beat 40.
    const continuous = runToBeat(DT60, 40);
    const continuousStates = readYardStates(continuous);

    // Save at beat 20, reopen, then walk another 20 beats to beat 40.
    const savedAt20 = runToBeat(DT60, 20);
    const order = writeYardWorkOrder(savedAt20);

    // The saved manifest itself validates and round-trips through JSON text.
    expect(validateSchema(order), JSON.stringify(validateSchema.errors)).toBe(true);
    const reopened = openYardWorkOrder(JSON.parse(JSON.stringify(order)));
    expect(validateSchema(Serializer.toJson(reopened.world)), JSON.stringify(validateSchema.errors)).toBe(true);

    // Magnet configuration survived the write/open.
    expect(reopened.magnet.getCoefficient()).toBe(1.2);
    expect(reopened.magnet.getRange()).toBe(4);
    expect(reopened.magnet.getPosition().x).toBe(0);
    expect(reopened.magnet.getPosition().y).toBe(0);

    // Masses are still 0.24 and 0.96 after reopening.
    const reopenedAt20 = readYardStates(reopened);
    expect(reopenedAt20[0].mass).toBeCloseTo(0.24, 12);
    expect(reopenedAt20[1].mass).toBeCloseTo(0.96, 12);
    expect(reopenedAt20[2].mass).toBeCloseTo(0.24, 12);
    expect(reopenedAt20[3].mass).toBeCloseTo(0.24, 12);

    // The four crates carry no remarks: body/fixture user data is empty after
    // reopening, and no notes field exists in the manifest.
    reopened.boxes.forEach((box) => {
      expect(box.body.getUserData()).toBeFalsy();
      expect(box.body.getFixtureList()!.getUserData()).toBeFalsy();
    });
    expect(JSON.stringify(order)).not.toContain("notes");
    expect(JSON.stringify(order)).not.toContain("remark");

    runYardBeats(reopened, 20, DT60);
    const reopenedStates = readYardStates(reopened);

    // Ticket's beat-40 expectations for the reopened run.
    expect(reopenedStates[0].x).toBeCloseTo(Number(ORACLE_60[40][0].x), DIGITS);
    expect(reopenedStates[0].vx).toBeCloseTo(Number(ORACLE_60[40][0].vx), DIGITS);
    expect(reopenedStates[2].y).toBeCloseTo(Number(ORACLE_60[40][2].y), DIGITS);
    expect(reopenedStates[2].vy).toBeCloseTo(Number(ORACLE_60[40][2].vy), DIGITS);
    expect(reopenedStates[3].x).toBe(6);
    expect(reopenedStates[3].y).toBe(0);

    // And the reopened continuation is bit-for-bit (to floating tolerance)
    // the same trajectory as the uninterrupted 40-beat run.
    reopenedStates.forEach((state, i) => {
      expect(state.x).toBeCloseTo(continuousStates[i].x, 14);
      expect(state.y).toBeCloseTo(continuousStates[i].y, 14);
      expect(state.vx).toBeCloseTo(continuousStates[i].vx, 14);
      expect(state.vy).toBeCloseTo(continuousStates[i].vy, 14);
    });
  });

  it("round-trips the manifest through Serializer.fromJson directly", () => {
    const scene = runToBeat(DT60, 20);
    const json = Serializer.toJson(scene.world);
    const restoredWorld = Serializer.fromJson(json);
    const restoredMagnet = restoredWorld.getMagnet();
    expect(restoredMagnet).not.toBeNull();
    expect(restoredMagnet!.getCoefficient()).toBe(1.2);
    expect(restoredMagnet!.getRange()).toBe(4);
    expect(Serializer.toJson(restoredWorld)).toEqual(json);
  });
});

describe("yard-magnet: force law and aliases", () => {
  it("implements |F| = k/r² toward the origin with the 4 m cutoff", () => {
    const magnet = new YardMagnet();
    const at2 = magnet.forceAt({ x: 2, y: 0 });
    expect(at2.x).toBeCloseTo(-0.3, 15); // 1.2 / 2² = 0.3
    expect(at2.y).toBe(0);

    const at25 = magnet.forceAt({ x: 0, y: 2.5 });
    expect(at25.x).toBe(0);
    expect(at25.y).toBeCloseTo(-0.192, 15); // 1.2 / 2.5² = 0.192

    // Boundary is inclusive: r === 4 still pulls with magnitude 1.2/16 = 0.075.
    const atEdge = magnet.forceAt({ x: 4, y: 0 });
    expect(atEdge.x).toBeCloseTo(-0.075, 15);

    // Beyond the range: no suction (the x=6 crate).
    expect(magnet.forceAt({ x: 4.0000001, y: 0 })).toEqual({ x: 0, y: 0 });
    expect(magnet.forceAt({ x: 6, y: 0 })).toEqual({ x: 0, y: 0 });
    expect(magnet.isInRange({ x: 4, y: 0 })).toBe(true);
    expect(magnet.isInRange({ x: 4.1, y: 0 })).toBe(false);

    // Singular origin is treated as zero rather than NaN/Infinity.
    expect(magnet.forceAt({ x: 0, y: 0 })).toEqual({ x: 0, y: 0 });
  });

  it("accepts the vocabulary aliases for coefficient, range and position", () => {
    const aliased = new YardMagnet({
      strength: 2,
      radius: 3,
      center: { x: 1, y: 0 },
    } as any);
    expect(aliased.getCoefficient()).toBe(2);
    expect(aliased.getRange()).toBe(3);
    expect(aliased.getPosition().x).toBe(1);
    // Distance to (4,0) from (1,0) is exactly the range -> pulls.
    expect(aliased.forceAt({ x: 4, y: 0 }).x).toBeCloseTo(-(2 / 9), 15);
    // The short name is the same class.
    expect(Magnet).toBe(YardMagnet);
    expect(new Magnet({ coefficient: 0.5 }).getCoefficient()).toBe(0.5);
  });

  it("can switch the coefficient to zero and back", () => {
    const magnet = new YardMagnet();
    magnet.setCoefficient(0);
    expect(magnet.forceAt({ x: 2, y: 0 })).toEqual({ x: 0, y: 0 });
    magnet.coefficient = 1.2;
    expect(magnet.forceAt({ x: 2, y: 0 }).x).toBeCloseTo(-0.3, 15);
  });
});

describe("yard-magnet: entry points and ticket aliases", () => {
  it("exposes the same YardMagnet class through every deep-import facade", () => {
    expect(Magnet).toBe(YardMagnet);
    expect(MagnetFromDynamicsFacade).toBe(YardMagnet);
    expect(YardMagnetFromDynamicsFacade).toBe(YardMagnet);
    expect(YardMagnetFromFeatureFacade).toBe(YardMagnet);
  });

  it("supports the create/save/load alias spellings", () => {
    const scene = createYardMagnetScene({ dt: DT60 });
    expect(scene).toBeDefined();
    runYardBeats(scene, 1, DT60);
    const ticket = saveYardWorkOrder(scene);
    expect(Array.isArray(ticket)).toBe(true);
    const reopened = loadYardWorkOrder(JSON.stringify(ticket));
    expect(reopened.magnet.getCoefficient()).toBe(1.2);
    expect(readYardStates(reopened)[0].x).toBeCloseTo(Number(ORACLE_60[1][0].x), DIGITS);
    // The canonical spellings are the same functions.
    expect(saveYardWorkOrder).toBe(writeYardWorkOrder);
    expect(loadYardWorkOrder).toBe(openYardWorkOrder);
    expect(createYardMagnetScene).toBe(createYardScene);
    // writeYardWorkOrderText stays available for file-style tickets.
    expect(typeof writeYardWorkOrderText(scene)).toBe("string");
  });
});
