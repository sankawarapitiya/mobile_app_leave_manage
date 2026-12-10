import { doc, getDoc, setDoc } from 'firebase/firestore';
import { db, isFirebaseConfigured } from './firebase/config';
import { LeaveRequest } from '../types';

/**
 * Lightweight Local ML Model — Automated Leave Approval Assistant (Mobile)
 * Mirrors Attendance_System/attendance_system/src/aiLeaveModel.js.
 *
 * Trains automatically on ongoing approval/rejection decisions using Online Logistic
 * Regression (SGD with L2 regularization) and persists weights to Firestore
 * `organizations/{orgId}/settings/ai_leave_model`.
 */

export type AiRecommendation = 'APPROVE' | 'REVIEW' | 'REJECT';
export type AiConfidence = 'High' | 'Medium' | 'Low';

export interface AiModelWeights {
  daysNorm: number;
  hasConflict: number;
  deptCoverageRatio: number;
  balanceRatio: number;
  isShortNotice: number;
  isHalfDay: number;
  isPaidStatutory: number;
  empApprovalRate: number;
}

export interface AiLeaveModelState {
  orgId: string;
  version: number;
  weights: AiModelWeights;
  bias: number;
  samplesTrained: number;
  correctPredictions: number;
  accuracy: number;
  approvedCount: number;
  rejectedCount: number;
  lastTrainedAt: string | null;
  updatedAt: string;
}

export interface AiLeavePrediction {
  recommendation: AiRecommendation;
  approvalProbability: number;
  confidence: AiConfidence;
  reasons: string[];
  modelStats: {
    samplesTrained: number;
    accuracy: number;
    approvedCount: number;
    rejectedCount: number;
    lastTrainedAt: string | null;
  };
}

const FEATURE_NAMES: (keyof AiModelWeights)[] = [
  'daysNorm',
  'hasConflict',
  'deptCoverageRatio',
  'balanceRatio',
  'isShortNotice',
  'isHalfDay',
  'isPaidStatutory',
  'empApprovalRate',
];

const DEFAULT_WEIGHTS: AiModelWeights = {
  daysNorm: -0.45,
  hasConflict: -1.35,
  deptCoverageRatio: -1.10,
  balanceRatio: 1.20,
  isShortNotice: -0.35,
  isHalfDay: 0.40,
  isPaidStatutory: 0.30,
  empApprovalRate: 0.85,
};

const DEFAULT_BIAS = 0.25;
const LEARNING_RATE = 0.15;
const L2_REG = 0.01;
const DEFAULT_ORG_ID = process.env.EXPO_PUBLIC_DEFAULT_ORG_ID || 'DSOFFICE_LUNUGAMWEHERA';

const orgModelCache: Record<string, AiLeaveModelState> = {};

function sigmoid(z: number): number {
  const clamped = Math.max(-20, Math.min(20, z));
  return 1 / (1 + Math.exp(-clamped));
}

function createDefaultModel(orgId: string): AiLeaveModelState {
  return {
    orgId,
    version: 1,
    weights: { ...DEFAULT_WEIGHTS },
    bias: DEFAULT_BIAS,
    samplesTrained: 0,
    correctPredictions: 0,
    accuracy: 0,
    approvedCount: 0,
    rejectedCount: 0,
    lastTrainedAt: null,
    updatedAt: new Date().toISOString(),
  };
}

export function getLocalAiModel(orgId: string = DEFAULT_ORG_ID): AiLeaveModelState {
  const key = (orgId || DEFAULT_ORG_ID).trim().toUpperCase();
  if (!orgModelCache[key]) {
    orgModelCache[key] = createDefaultModel(key);
  }
  return orgModelCache[key];
}

export async function loadAiModelFromCloud(orgId: string = DEFAULT_ORG_ID): Promise<AiLeaveModelState> {
  const key = (orgId || DEFAULT_ORG_ID).trim().toUpperCase();
  if (!isFirebaseConfigured || !db) return getLocalAiModel(key);

  try {
    const snap = await getDoc(doc(db, 'organizations', key, 'settings', 'ai_leave_model'));
    if (snap.exists()) {
      const data = snap.data() as Partial<AiLeaveModelState>;
      const merged: AiLeaveModelState = {
        ...createDefaultModel(key),
        ...data,
        orgId: key,
        weights: { ...DEFAULT_WEIGHTS, ...(data.weights || {}) },
      };
      orgModelCache[key] = merged;
      return merged;
    }
  } catch (err) {
    console.warn('[aiLeaveModelService] loadAiModelFromCloud notice:', err);
  }
  return getLocalAiModel(key);
}

export async function saveAiModelToCloud(model: AiLeaveModelState): Promise<void> {
  const key = (model.orgId || DEFAULT_ORG_ID).trim().toUpperCase();
  orgModelCache[key] = model;
  if (!isFirebaseConfigured || !db) return;

  try {
    await setDoc(doc(db, 'organizations', key, 'settings', 'ai_leave_model'), model, { merge: true });
  } catch (err) {
    console.warn('[aiLeaveModelService] saveAiModelToCloud notice:', err);
  }
}

export function extractLeaveFeatures(
  request: Partial<LeaveRequest>,
  context: {
    hasConflict?: boolean;
    departmentSize?: number;
    departmentAwayCount?: number;
    balanceRatio?: number;
    empApprovalRate?: number;
  } = {}
): AiModelWeights {
  const days = Number(request.totalDays ?? request.daysRequested ?? 1) || 1;
  const daysNorm = Math.min(1, Math.max(0, days / 7));

  const hasConflict = context.hasConflict || request.hasConflict ? 1 : 0;
  const deptTotal = Math.max(1, Number(context.departmentSize || 5));
  const deptAway = Math.max(0, Number(context.departmentAwayCount ?? (hasConflict ? 1 : 0)));
  const deptCoverageRatio = Math.min(1, deptAway / deptTotal);

  const balanceRatio =
    context.balanceRatio !== undefined ? Math.min(1, Math.max(0, context.balanceRatio)) : 0.8;

  let isShortNotice = 0;
  const startStr = String(request.startDate || '').slice(0, 10);
  const createdStr = String(request.createdAt || new Date().toISOString()).slice(0, 10);
  if (startStr && createdStr) {
    const diffDays = (new Date(startStr).getTime() - new Date(createdStr).getTime()) / (1000 * 60 * 60 * 24);
    if (Number.isFinite(diffDays) && diffDays <= 2) {
      isShortNotice = 1;
    }
  }

  const dayType = String(request.dayType || (request as any).day_type || 'FULL_DAY').toUpperCase();
  const isHalfDay =
    request.isHalfDay || dayType === 'FIRST_HALF' || dayType === 'SECOND_HALF' || dayType === 'HALF_DAY' ? 1 : 0;

  const code = String(request.leaveTypeCode || request.leaveType || '').toUpperCase();
  const isPaidStatutory = ['CAS', 'CL', 'CASUAL', 'MED', 'SL', 'SICK', 'MEDICAL', 'ANN', 'AL', 'ANNUAL', 'VAC'].includes(code)
    ? 1
    : 0;

  const empApprovalRate =
    context.empApprovalRate !== undefined ? Math.min(1, Math.max(0, context.empApprovalRate)) : 0.75;

  return {
    daysNorm,
    hasConflict,
    deptCoverageRatio,
    balanceRatio,
    isShortNotice,
    isHalfDay,
    isPaidStatutory,
    empApprovalRate,
  };
}

export function predictLeaveDecision(
  orgId: string,
  request: Partial<LeaveRequest>,
  context: {
    hasConflict?: boolean;
    departmentSize?: number;
    departmentAwayCount?: number;
    balanceRatio?: number;
    empApprovalRate?: number;
  } = {}
): AiLeavePrediction {
  const model = getLocalAiModel(orgId);
  const features = extractLeaveFeatures(request, context);

  let z = model.bias;
  for (const name of FEATURE_NAMES) {
    z += (model.weights[name] || 0) * (features[name] || 0);
  }

  const prob = sigmoid(z);
  const approvalProbability = Math.round(prob * 100);

  let recommendation: AiRecommendation = 'REVIEW';
  if (approvalProbability >= 68) {
    recommendation = 'APPROVE';
  } else if (approvalProbability <= 38) {
    recommendation = 'REJECT';
  }

  const distanceFromMid = Math.abs(prob - 0.5);
  let confidence: AiConfidence = 'Low';
  if (distanceFromMid >= 0.28 && model.samplesTrained >= 5) {
    confidence = 'High';
  } else if (distanceFromMid >= 0.16) {
    confidence = 'Medium';
  }

  const reasons: string[] = [];
  if (features.hasConflict === 1) {
    reasons.push('Department coverage overlap detected');
  } else {
    reasons.push('No department coverage conflict');
  }
  if (features.isHalfDay === 1) {
    reasons.push('Minimal impact (Half-Day request)');
  } else if (features.daysNorm >= 0.7) {
    reasons.push('Extended duration leave request');
  }
  if (features.isShortNotice === 1) {
    reasons.push('Short notice submission');
  }
  if (model.samplesTrained > 0) {
    reasons.push(`Learned from ${model.samplesTrained} past decisions (${model.accuracy}% accuracy)`);
  } else {
    reasons.push('Baseline HR model (auto-learns as you review)');
  }

  return {
    recommendation,
    approvalProbability,
    confidence,
    reasons,
    modelStats: {
      samplesTrained: model.samplesTrained,
      accuracy: model.accuracy,
      approvedCount: model.approvedCount,
      rejectedCount: model.rejectedCount,
      lastTrainedAt: model.lastTrainedAt,
    },
  };
}

export async function learnFromDecision(
  orgId: string,
  request: Partial<LeaveRequest>,
  decision: 'approved' | 'rejected'
): Promise<AiLeaveModelState> {
  const model = getLocalAiModel(orgId);
  const label = decision === 'approved' ? 1 : 0;
  const features = extractLeaveFeatures(request, {
    hasConflict: Boolean(request.hasConflict),
  });

  let z = model.bias;
  for (const name of FEATURE_NAMES) {
    z += (model.weights[name] || 0) * (features[name] || 0);
  }
  const pred = sigmoid(z);
  const predictedLabel = pred >= 0.5 ? 1 : 0;

  model.samplesTrained += 1;
  if (predictedLabel === label) {
    model.correctPredictions += 1;
  }
  if (label === 1) model.approvedCount += 1;
  else model.rejectedCount += 1;

  model.accuracy = Math.round((model.correctPredictions / model.samplesTrained) * 100);

  const error = pred - label;
  for (const name of FEATURE_NAMES) {
    const w = model.weights[name] || 0;
    const grad = error * (features[name] || 0) + L2_REG * (w - DEFAULT_WEIGHTS[name]);
    model.weights[name] = Number((w - LEARNING_RATE * grad).toFixed(4));
  }
  model.bias = Number((model.bias - LEARNING_RATE * error).toFixed(4));
  model.lastTrainedAt = new Date().toISOString();
  model.updatedAt = model.lastTrainedAt;

  await saveAiModelToCloud(model);
  return model;
}

export async function trainAiModelFromRequests(
  orgId: string,
  allRequests: LeaveRequest[]
): Promise<AiLeaveModelState> {
  const key = (orgId || DEFAULT_ORG_ID).trim().toUpperCase();
  const fresh = createDefaultModel(key);
  orgModelCache[key] = fresh;

  const resolved = allRequests
    .filter((r) => r.status === 'approved' || r.status === 'rejected')
    .sort((a, b) => String(a.createdAt || a.startDate || '').localeCompare(String(b.createdAt || b.startDate || '')));

  for (const req of resolved) {
    const label = req.status === 'approved' ? 1 : 0;
    const features = extractLeaveFeatures(req, { hasConflict: Boolean(req.hasConflict) });

    let z = fresh.bias;
    for (const name of FEATURE_NAMES) {
      z += (fresh.weights[name] || 0) * (features[name] || 0);
    }
    const pred = sigmoid(z);
    fresh.samplesTrained += 1;
    if ((pred >= 0.5 ? 1 : 0) === label) fresh.correctPredictions += 1;
    if (label === 1) fresh.approvedCount += 1;
    else fresh.rejectedCount += 1;
    fresh.accuracy = Math.round((fresh.correctPredictions / fresh.samplesTrained) * 100);

    const error = pred - label;
    for (const name of FEATURE_NAMES) {
      const w = fresh.weights[name] || 0;
      const grad = error * (features[name] || 0) + L2_REG * (w - DEFAULT_WEIGHTS[name]);
      fresh.weights[name] = Number((w - LEARNING_RATE * grad).toFixed(4));
    }
    fresh.bias = Number((fresh.bias - LEARNING_RATE * error).toFixed(4));
  }

  if (resolved.length > 0) {
    fresh.lastTrainedAt = new Date().toISOString();
    fresh.updatedAt = fresh.lastTrainedAt;
    await saveAiModelToCloud(fresh);
  }
  return fresh;
}
