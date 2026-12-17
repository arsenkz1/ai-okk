const test = require("node:test");
const assert = require("node:assert/strict");

const {
  SOURCE_PIPELINE_IDS,
  TARGET_PIPELINE_ID,
  TARGET_STATUS_ID,
  INACTIVITY_MS,
  ALLOWED_INACTIVITY_SOURCE_STAGES,
  INACTIVITY_STAGE_PRIORITY_GROUPS,
  INACTIVITY_SOURCE_PIPELINES,
  DIRECT_LEAD_WEBHOOK_ACTIONS,
  isSourcePipeline,
  isDue,
  isActiveEditableStage,
  isSupportedDirectLeadWebhookAction,
  isDirectLeadActivity,
  canWatchLeadInPipeline,
  isAllowedInactivitySourceStage,
  inactivityStagePriority,
} = require("../dist/services/leadInactivityPolicy");

test("defines the approved source and target pipeline policy", () => {
  assert.deepEqual(
    INACTIVITY_SOURCE_PIPELINES.map(({ pipelineId, name, takenInWork, qualified }) => (
      [pipelineId, name, takenInWork, qualified]
    )),
    [
      [6909890, "UZUM", 58160718, 58160726],
      [9055778, "EXODE", 72917582, 72917586],
      [9888398, "\u0414\u0430\u0442\u0430", 78602098, 78631750],
      [11071910, "\u0412\u0438\u0434\u0435\u043e\u0447\u0430\u0442", 86963442, 86963446],
    ],
  );
  assert.deepEqual(
    [...SOURCE_PIPELINE_IDS].sort((a, b) => a - b),
    [6909890, 9055778, 9888398, 11071910],
  );
  assert.equal(TARGET_PIPELINE_ID, 9055770);
  assert.equal(TARGET_STATUS_ID, 72917546);
  for (const pipelineId of SOURCE_PIPELINE_IDS) {
    assert.equal(isSourcePipeline(pipelineId), true);
  }
  assert.equal(isSourcePipeline(9055770), false);
  assert.equal(isSourcePipeline(6945006), false);
  assert.equal(isSourcePipeline(8425422), false);
  assert.equal(isSourcePipeline(10630306), false);
  assert.equal(isSourcePipeline(10734414), false);
});

test("never lists the target pipeline or a duplicate stage as an inactivity source", () => {
  assert.equal(SOURCE_PIPELINE_IDS.includes(TARGET_PIPELINE_ID), false);
  assert.equal(new Set(SOURCE_PIPELINE_IDS).size, SOURCE_PIPELINE_IDS.length);
  const stageKeys = ALLOWED_INACTIVITY_SOURCE_STAGES.map(({ pipelineId, statusId }) => `${pipelineId}:${statusId}`);
  assert.equal(new Set(stageKeys).size, stageKeys.length);
  assert.equal(ALLOWED_INACTIVITY_SOURCE_STAGES.length, SOURCE_PIPELINE_IDS.length);
});

test("moves only the taken-in-work stage of every source pipeline", () => {
  assert.equal(INACTIVITY_STAGE_PRIORITY_GROUPS.length, 1);
  const [takenGroup] = INACTIVITY_STAGE_PRIORITY_GROUPS;
  assert.deepEqual(
    takenGroup.map(({ pipelineId, statusId }) => [pipelineId, statusId]),
    INACTIVITY_SOURCE_PIPELINES.map((pipeline) => [pipeline.pipelineId, pipeline.takenInWork]),
  );
  assert.deepEqual(takenGroup[0], { pipelineId: 6909890, statusId: 58160718 });

  const stageKey = ({ pipelineId, statusId }) => `${pipelineId}:${statusId}`;
  assert.deepEqual(
    INACTIVITY_STAGE_PRIORITY_GROUPS.flat().map(stageKey).sort(),
    ALLOWED_INACTIVITY_SOURCE_STAGES.map(stageKey).sort(),
  );
  assert.equal(inactivityStagePriority(6909890, 58160718), 0);
  assert.equal(inactivityStagePriority(9055778, 72917582), 0);
  assert.equal(inactivityStagePriority(9055778, 72917586), null, "qualified has no priority: it is not moved");
  assert.equal(inactivityStagePriority(6909890, 58160902), null, "OZHOP has no priority: it is not moved");
});

test("treats exactly 72 elapsed calendar hours as due but never earlier", () => {
  const now = new Date("2026-07-19T12:00:00.000Z");
  const exactlyDue = new Date(now.getTime() - INACTIVITY_MS);
  const oneMillisecondEarly = new Date(exactlyDue.getTime() + 1);

  assert.equal(INACTIVITY_MS, 72 * 60 * 60 * 1000);
  assert.equal(isDue(exactlyDue, now), true);
  assert.equal(isDue(oneMillisecondEarly, now), false);
});

test("allows inactivity watches only from the taken-in-work stage of every source pipeline", () => {
  for (const pipeline of INACTIVITY_SOURCE_PIPELINES) {
    assert.equal(isAllowedInactivitySourceStage(pipeline.pipelineId, pipeline.takenInWork), true);
    // Qualified left the rollout on 2026-12-17.
    assert.equal(isAllowedInactivitySourceStage(pipeline.pipelineId, pipeline.qualified), false, `${pipeline.name} qualified`);
  }
  // OZHOP left the rollout on 2026-10-30 in every source pipeline.
  for (const [pipelineId, ozhop] of [[6909890, 58160902], [9055778, 72919958], [9888398, 78631754], [11071910, 86963494]]) {
    assert.equal(isAllowedInactivitySourceStage(pipelineId, ozhop), false, `${pipelineId}:${ozhop}`);
  }

  // New-lead stages, closed stages, and cross-pipeline stage IDs stay excluded.
  assert.equal(isAllowedInactivitySourceStage(6909890, 58160714), false);
  assert.equal(isAllowedInactivitySourceStage(9055778, 87347062), false);
  assert.equal(isAllowedInactivitySourceStage(9888398, 78602094), false);
  // The WB, accounting and AI pipelines are deliberately excluded, working stages included.
  for (const [pipelineId, takenInWork, qualified, ozhop] of [
    [8425422, 68567422, 68567458, 68567462],
    [10630306, 83801774, 83801898, 83801778],
    [10734414, 84554886, 84554934, 84554938],
  ]) {
    for (const statusId of [takenInWork, qualified, ozhop]) {
      assert.equal(isAllowedInactivitySourceStage(pipelineId, statusId), false);
    }
  }
  assert.equal(isAllowedInactivitySourceStage(6945006, 58398434), false);
  assert.equal(isAllowedInactivitySourceStage(6909890, 142), false);
  assert.equal(isAllowedInactivitySourceStage(9055778, 143), false);
});

test("accepts only active editable source stages", () => {
  assert.equal(isActiveEditableStage({ type: 0, is_editable: true }), true);
  assert.equal(isActiveEditableStage({ type: 0, is_editable: false }), false);
  assert.equal(isActiveEditableStage({ type: 1, is_editable: true }), false);
  assert.equal(isActiveEditableStage(undefined), false);
});

test("recognizes only the complete approved direct-lead webhook action list", () => {
  assert.deepEqual([...DIRECT_LEAD_WEBHOOK_ACTIONS], [
    "add_lead",
    "update_lead",
    "status_lead",
    "responsible_lead",
    "restore_lead",
    "delete_lead",
    "add_task",
    "update_task",
    "delete_task",
    "note_lead",
  ]);
  assert.equal(isSupportedDirectLeadWebhookAction("add_lead"), true);
  assert.equal(isSupportedDirectLeadWebhookAction("update_task"), true);
  assert.equal(isSupportedDirectLeadWebhookAction("note_lead"), true);
  assert.equal(isSupportedDirectLeadWebhookAction("add_contact"), false);
  assert.equal(isSupportedDirectLeadWebhookAction("leads.add"), false);
});

test("never accepts contact events as direct lead activity", () => {
  assert.equal(isDirectLeadActivity({ action: "update_lead", entityType: "contacts", leadId: 100, pipelineId: 9055778 }), false);
  assert.equal(isDirectLeadActivity({ action: "add_task", entityType: "contacts", leadId: 100, pipelineId: 9055778 }), false);
  assert.equal(isDirectLeadActivity({ action: "add_task", entityType: "leads", leadId: 100, pipelineId: 9055778, statusId: 72917582 }), true);
  assert.equal(isDirectLeadActivity({ action: "note_lead", entityType: "leads", leadId: 100, pipelineId: 9055778, statusId: 72917582 }), true);
  assert.equal(isDirectLeadActivity({ action: "note_lead", entityType: "leads", leadId: 100, pipelineId: 9055778, statusId: 72917586 }), false);
  assert.equal(isDirectLeadActivity({ action: "unknown", entityType: "leads", leadId: 100 }), false);
});

test("safely rejects malformed direct-lead activity candidates", () => {
  assert.equal(isDirectLeadActivity(null), false);
  assert.equal(isDirectLeadActivity(undefined), false);
  assert.equal(isDirectLeadActivity({ entityType: "leads", leadId: 100, pipelineId: 9055778 }), false);
  assert.equal(isDirectLeadActivity({ action: "update_lead", entityType: "leads", leadId: 1.5, pipelineId: 9055778 }), false);
  assert.equal(isDirectLeadActivity({ action: "update_lead", entityType: "leads", leadId: 0, pipelineId: 9055778 }), false);
  assert.equal(isDirectLeadActivity({ action: "update_lead", entityType: "leads", leadId: -1, pipelineId: 9055778 }), false);
  assert.equal(isDirectLeadActivity({ action: "update_lead", entityType: "leads", leadId: 100 }), false);
});

test("does not create a direct-lead activity record for a target-pipeline lead", () => {
  for (const pipelineId of SOURCE_PIPELINE_IDS) {
    assert.equal(canWatchLeadInPipeline(pipelineId), true);
  }
  assert.equal(canWatchLeadInPipeline(TARGET_PIPELINE_ID), false);
  assert.equal(
    isDirectLeadActivity({
      action: "update_lead",
      entityType: "leads",
      leadId: 100,
      pipelineId: TARGET_PIPELINE_ID,
    }),
    false
  );
});
