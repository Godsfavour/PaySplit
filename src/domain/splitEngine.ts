import type {
  AllocationMethod,
  DestinationType,
  ExecutionItemStatus,
  ExecutionStatus,
  SplitRule,
} from './types.ts';

export interface SplitCalculationInput {
  originalSalaryKobo: number;
  availableFundsKobo: number;
  rules: SplitRule[];
  /** Optional deterministic transfer simulation map keyed by ruleId */
  transferOutcomeOverrides?: Record<string, 'Successful' | 'Pending' | 'Failed'>;
}

export interface CalculatedSplitItem {
  ruleId: string;
  ruleName: string;
  destinationType: DestinationType;
  destinationId: string;
  destinationName: string;
  priority: number;
  allocationMethod: AllocationMethod;
  allocationValue: number;
  requestedKobo: number;
  actualKobo: number;
  availableBeforeKobo: number;
  availableAfterKobo: number;
  status: ExecutionItemStatus;
  skipReason: string;
}

export interface SplitCalculationResult {
  originalSalaryKobo: number;
  startingAvailableKobo: number;
  allocatedAmountKobo: number;
  walletAllocatedKobo: number;
  beneficiaryAllocatedKobo: number;
  pendingReservedKobo: number;
  remainingSalaryKobo: number;
  status: ExecutionStatus;
  items: CalculatedSplitItem[];
}

function getCreatedAtOrderMs(rule: SplitRule): number {
  if (typeof rule.createdAtMs === 'number') return rule.createdAtMs;
  if (rule.createdAt && typeof (rule.createdAt as { toMillis?: () => number }).toMillis === 'function') {
    return (rule.createdAt as { toMillis: () => number }).toMillis();
  }
  return 0;
}

/**
 * Deterministic PaySplit calculation engine using pure integer Kobo arithmetic.
 *
 * Rules:
 * - Evaluates only active rules, sorted by ascending priority (1 = highest),
 *   breaking ties by earlier creation timestamp then rule ID.
 * - Percentage rules compute requestedKobo from `originalSalaryKobo` using integer
 *   floor rounding so rounding never causes total allocations to exceed available funds.
 * - Fixed-amount rules never partially execute: if `remainingAvailableKobo < requestedKobo`,
 *   the rule is skipped with `Insufficient Funds` and evaluation continues.
 * - Failed external beneficiary transfers never deduct funds permanently.
 * - Unallocated remainder stays in the salary collection account.
 */
export function calculateSplitAllocation(input: SplitCalculationInput): SplitCalculationResult {
  if (!Number.isSafeInteger(input.originalSalaryKobo) || input.originalSalaryKobo <= 0) {
    throw new Error('Original salary must be a positive integer in Kobo.');
  }
  if (!Number.isSafeInteger(input.availableFundsKobo) || input.availableFundsKobo < 0) {
    throw new Error('Available funds must be a non-negative integer in Kobo.');
  }

  const activeRules = input.rules
    .filter((rule) => rule.status === 'active')
    .slice()
    .sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority;
      const timeDiff = getCreatedAtOrderMs(a) - getCreatedAtOrderMs(b);
      if (timeDiff !== 0) return timeDiff;
      return a.id.localeCompare(b.id);
    });

  let remainingKobo = input.availableFundsKobo;
  let walletAllocatedKobo = 0;
  let beneficiaryAllocatedKobo = 0;
  let pendingReservedKobo = 0;

  const items: CalculatedSplitItem[] = [];

  for (const rule of activeRules) {
    const requestedKobo =
      rule.allocationMethod === 'percentage'
        ? Math.floor((input.originalSalaryKobo * rule.allocationValue) / 10000)
        : rule.allocationValue;

    const availableBeforeKobo = remainingKobo;

    if (requestedKobo <= 0) {
      items.push({
        ruleId: rule.id,
        ruleName: rule.name,
        destinationType: rule.destinationType,
        destinationId: rule.destinationId,
        destinationName: rule.destinationName,
        priority: rule.priority,
        allocationMethod: rule.allocationMethod,
        allocationValue: rule.allocationValue,
        requestedKobo,
        actualKobo: 0,
        availableBeforeKobo,
        availableAfterKobo: remainingKobo,
        status: 'Skipped',
        skipReason: 'Zero allocation calculated',
      });
      continue;
    }

    if (remainingKobo < requestedKobo) {
      items.push({
        ruleId: rule.id,
        ruleName: rule.name,
        destinationType: rule.destinationType,
        destinationId: rule.destinationId,
        destinationName: rule.destinationName,
        priority: rule.priority,
        allocationMethod: rule.allocationMethod,
        allocationValue: rule.allocationValue,
        requestedKobo,
        actualKobo: 0,
        availableBeforeKobo,
        availableAfterKobo: remainingKobo,
        status: 'Skipped',
        skipReason: 'Insufficient Funds',
      });
      continue;
    }

    const simulatedOutcome =
      rule.destinationType === 'beneficiary'
        ? input.transferOutcomeOverrides?.[rule.id] ?? 'Successful'
        : 'Successful';

    if (simulatedOutcome === 'Failed') {
      // Never deduct permanently for a failed external transfer
      items.push({
        ruleId: rule.id,
        ruleName: rule.name,
        destinationType: rule.destinationType,
        destinationId: rule.destinationId,
        destinationName: rule.destinationName,
        priority: rule.priority,
        allocationMethod: rule.allocationMethod,
        allocationValue: rule.allocationValue,
        requestedKobo,
        actualKobo: 0,
        availableBeforeKobo,
        availableAfterKobo: remainingKobo,
        status: 'Failed',
        skipReason: 'Provider transfer failed; funds retained in salary account',
      });
      continue;
    }

    if (simulatedOutcome === 'Pending') {
      remainingKobo -= requestedKobo;
      pendingReservedKobo += requestedKobo;
      items.push({
        ruleId: rule.id,
        ruleName: rule.name,
        destinationType: rule.destinationType,
        destinationId: rule.destinationId,
        destinationName: rule.destinationName,
        priority: rule.priority,
        allocationMethod: rule.allocationMethod,
        allocationValue: rule.allocationValue,
        requestedKobo,
        actualKobo: requestedKobo,
        availableBeforeKobo,
        availableAfterKobo: remainingKobo,
        status: 'Pending',
        skipReason: '',
      });
      continue;
    }

    remainingKobo -= requestedKobo;
    if (rule.destinationType === 'wallet') {
      walletAllocatedKobo += requestedKobo;
    } else {
      beneficiaryAllocatedKobo += requestedKobo;
    }

    items.push({
      ruleId: rule.id,
      ruleName: rule.name,
      destinationType: rule.destinationType,
      destinationId: rule.destinationId,
      destinationName: rule.destinationName,
      priority: rule.priority,
      allocationMethod: rule.allocationMethod,
      allocationValue: rule.allocationValue,
      requestedKobo,
      actualKobo: requestedKobo,
      availableBeforeKobo,
      availableAfterKobo: remainingKobo,
      status: 'Successful',
      skipReason: '',
    });
  }

  const allocatedAmountKobo = walletAllocatedKobo + beneficiaryAllocatedKobo;

  let status: ExecutionStatus = 'Successful';
  if (items.length === 0) {
    status = 'Successful';
  } else {
    const hasFailed = items.some((i) => i.status === 'Failed');
    const hasSkipped = items.some((i) => i.status === 'Skipped');
    const hasPending = items.some((i) => i.status === 'Pending');
    const hasSuccess = items.some((i) => i.status === 'Successful');

    if (hasFailed && !hasSuccess && !hasPending && !hasSkipped) {
      status = 'Failed';
    } else if (hasPending && !hasFailed && !hasSkipped && !hasSuccess) {
      status = 'Pending';
    } else if (hasFailed || hasSkipped || hasPending) {
      status = 'Partially Completed';
    } else {
      status = 'Successful';
    }
  }

  return {
    originalSalaryKobo: input.originalSalaryKobo,
    startingAvailableKobo: input.availableFundsKobo,
    allocatedAmountKobo,
    walletAllocatedKobo,
    beneficiaryAllocatedKobo,
    pendingReservedKobo,
    remainingSalaryKobo: remainingKobo,
    status,
    items,
  };
}
