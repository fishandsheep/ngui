import type { Message } from "../../i18n/types";
import type { NginxBlock, NginxNode, SourceLocation } from "../ast";
import type { ConfigModel, LocationModel, ServerModel } from "../model";
import type { Confidence, FilesystemAssumption, RouteOutcome, RouteStep } from "../types";
import type { VariableScope } from "./variables";

/**
 * One possible life of a request. When an `if` condition depends on runtime
 * values the engine clones the world and continues both branches; the first
 * world to finish is the primary trace and the others become alternatives.
 */
export interface World {
  model: ConfigModel;
  server: ServerModel;
  /** Current location; undefined while the request is at server level. */
  location?: LocationModel;
  scope: VariableScope;
  /** `if` blocks taken as true inside the current location, in order. */
  activeIfs: NginxBlock[];
  validUnparsedUri: boolean;
  validLocation: boolean;
  internal: boolean;
  uriChanged: boolean;
  uriChanges: number;
  forksLeft: number;
  /** Branch decisions, `1` = taken; orders traces so taken branches lead. */
  path: number[];
  steps: RouteStep[];
  assumptions: Message[];
  limitations: Message[];
  confidence: Confidence;
  locationNodeIds: string[];
  /** Request states already visited by internal redirects (state → step index), to recognise cycles. */
  visited: Map<string, number>;
  /** Step indexes of visited states, in visit order. */
  visitedOrder: number[];
  /** Set once a filesystem assumption was made, so it is not forked again. */
  assumedFilesystem: boolean;
  /** Last location the request passed through; outcomes after a redirect are still described with it. */
  lastLocation?: LocationModel;
  /** True while the steps of an already seen cycle are being dropped. */
  collapsing: boolean;
  collapsedFrom?: number;
  outcome?: RouteOutcome;
  /** The "otherwise" of the final outcome, e.g. 404 when a static file is missing. */
  conditional?: Message;
  /** Interactive user override for filesystem checks (`auto` branches both). */
  filesystemAssumption: FilesystemAssumption;
  /** Continue processing with a new URI or inside a named location. */
  pending?:
    | { kind: "redirect"; uri: string; args: string; skipServerRewrite?: boolean }
    | { kind: "named"; location: LocationModel };
  /** Status being served through an `error_page`. */
  errorStatus?: number;
  inErrorPage: boolean;
  /** `return code "text"` bypasses error pages. */
  hasCustomBody: boolean;
}

/** A branch to trace in addition to the world it was cloned from. */
export interface Fork {
  world: World;
  /** Set when the branch resumes inside a rewrite phase (`if` conditions). */
  rewrite?: { scope: "server" | "location"; body: NginxBlock; directives: NginxNode[]; from: number };
}

const CONFIDENCE_ORDER: Confidence[] = ["high", "medium", "low"];

export function lowerConfidence(current: Confidence, next: Confidence): Confidence {
  return CONFIDENCE_ORDER.indexOf(next) > CONFIDENCE_ORDER.indexOf(current) ? next : current;
}

export function degrade(world: World, confidence: Confidence) {
  world.confidence = lowerConfidence(world.confidence, confidence);
}

export function cloneWorld(world: World): World {
  return {
    ...world,
    scope: {
      ...world.scope,
      request: { ...world.scope.request },
      captures: [...world.scope.captures],
      namedCaptures: { ...world.scope.namedCaptures },
      variables: new Map(world.scope.variables)
    },
    activeIfs: [...world.activeIfs],
    steps: [...world.steps],
    assumptions: [...world.assumptions],
    limitations: [...world.limitations],
    locationNodeIds: [...world.locationNodeIds],
    visited: new Map(world.visited),
    visitedOrder: [...world.visitedOrder],
    lastLocation: world.lastLocation
  };
}

export interface StepInput {
  phase: RouteStep["phase"];
  title: Message;
  details?: Message[];
  status?: RouteStep["status"];
  sources?: SourceLocation[];
  nodeIds?: string[];
  edgeIds?: string[];
}

export function addStep(world: World, step: StepInput) {
  if (world.collapsing) return;
  world.steps.push({
    id: `step-${world.steps.length}`,
    phase: step.phase,
    title: step.title,
    details: step.details ?? [],
    status: step.status ?? "matched",
    sources: step.sources ?? [],
    nodeIds: step.nodeIds ?? [],
    edgeIds: step.edgeIds ?? []
  });
}
