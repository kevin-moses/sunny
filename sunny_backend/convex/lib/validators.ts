import { literals } from "convex-helpers/validators";
import { v, type Infer } from "convex/values";
import {
  APPOINTMENT_DECISIONS,
  APPOINTMENT_KIND_NAMES,
  DECISION_REASONS,
  DOUBTS,
  ESCALATION_REASONS,
  INFO_TOPICS,
  SUSPICIONS,
} from "./mailConstants";

export const memberRole = v.union(v.literal("primary"), v.literal("member"), v.literal("viewer"));
export type MemberRole = Infer<typeof memberRole>;

export const deviceKind = v.union(v.literal("senior_phone"), v.literal("home_display"));
export type DeviceKind = Infer<typeof deviceKind>;

export const deviceScreen = v.object({ width: v.number(), height: v.number(), greys: v.number() });
export type DeviceScreen = Infer<typeof deviceScreen>;

export const DEVICE_KEYS = ["done", "talk"] as const;
export const deviceKey = v.union(...DEVICE_KEYS.map((key) => v.literal(key)));
export type DeviceKey = Infer<typeof deviceKey>;

export const CAROUSEL_PAGES = ["now", "today", "know", "ahead"] as const;
export const carouselPage = v.union(...CAROUSEL_PAGES.map((page) => v.literal(page)));
export type CarouselPage = Infer<typeof carouselPage>;

export const DEVICE_VIAS = ["button", "widget", "live_activity", "phone_app"] as const;
export const deviceVia = v.union(...DEVICE_VIAS.map((via) => v.literal(via)));
export type DeviceVia = Infer<typeof deviceVia>;

export const joinGrant = v.union(
  v.literal("senior_phone"),
  v.literal("home_display"),
  v.literal("caregiver_primary"),
  v.literal("caregiver_member"),
  v.literal("caregiver_viewer"),
);
export type JoinGrant = Infer<typeof joinGrant>;

export const taskType = v.union(
  v.literal("medication"),
  v.literal("appointment"),
  v.literal("routine"),
  v.literal("checklist"),
  v.literal("reminder"),
);
export type TaskType = Infer<typeof taskType>;

export const taskCreator = v.union(v.literal("caregiver"), v.literal("senior"));

export const instanceState = v.union(
  v.literal("upcoming"),
  v.literal("due"),
  v.literal("escalated"),
  v.literal("confirmed"),
  v.literal("missed"),
  v.literal("resolved"),
);
export type InstanceState = Infer<typeof instanceState>;

export const confirmVia = v.union(
  v.literal("button"),
  v.literal("widget"),
  v.literal("live_activity"),
  v.literal("phone_app"),
  v.literal("voice"),
  v.literal("caregiver"),
);
export type ConfirmVia = Infer<typeof confirmVia>;

export const escalationAction = v.union(
  v.literal("prompt_senior"),
  v.literal("alert_all_caregivers"),
);
export type EscalationAction = Infer<typeof escalationAction>;

export const actorKind = v.union(
  v.literal("caregiver"),
  v.literal("senior_device"),
  v.literal("agent"),
  v.literal("system"),
);
export type ActorKind = Infer<typeof actorKind>;

export const notificationKind = v.union(
  v.literal("senior_prompt"),
  v.literal("caregiver_alert"),
  v.literal("event_notice"),
  v.literal("digest"),
  v.literal("agent_flag"),
  v.literal("family_message"),
  v.literal("senior_note"),
  v.literal("mail_escalation"),
  v.literal("mail_update"),
  v.literal("senior_reshow"),
  v.literal("lock_screen_blind"),
);
export type NotificationKind = Infer<typeof notificationKind>;

export const outboxState = v.union(
  v.literal("pending"),
  v.literal("sent"),
  v.literal("skipped"),
  v.literal("failed"),
);
export type OutboxState = Infer<typeof outboxState>;

export const deliveryChannel = v.union(
  v.literal("apns"),
  v.literal("sms"),
  v.literal("live_activity"),
);
export type DeliveryChannel = Infer<typeof deliveryChannel>;

const PUSH_TYPES = ["alert", "liveactivity", "background", "widgets"] as const;
export const pushType = v.union(...PUSH_TYPES.map((type) => v.literal(type)));
export type PushType = Infer<typeof pushType>;

export const apnsMessage = v.object({
  pushType,
  priority: v.union(v.literal(5), v.literal(10)),
  expiresAt: v.number(),
  collapseId: v.optional(v.string()),
  body: v.string(),
});
export type ApnsMessage = Infer<typeof apnsMessage>;

const DEVICE_ICONS = ["pills", "calendar", "checklist", "bell", "clock"] as const;
export const deviceIcon = v.union(...DEVICE_ICONS.map((icon) => v.literal(icon)));
export type DeviceIcon = Infer<typeof deviceIcon>;

export const activityCard = v.object({
  instanceId: v.id("taskInstances"),
  step: v.number(),
  stepCount: v.number(),
  stepText: v.union(v.string(), v.null()),
  label: v.string(),
  sentence: v.union(v.string(), v.null()),
  detail: v.union(v.string(), v.null()),
  icon: deviceIcon,
  startsAt: v.number(),
  endsAt: v.number(),
});
export type ActivityCard = Infer<typeof activityCard>;

export const activityClosed = v.object({
  kind: v.union(v.literal("done"), v.literal("over")),
  at: v.number(),
});
export type ActivityClosed = Infer<typeof activityClosed>;

export const activityContent = v.object({
  card: activityCard,
  nextSteps: v.array(v.string()),
  closed: v.union(activityClosed, v.null()),
});
export type ActivityContent = Infer<typeof activityContent>;

export const activityEndReason = v.union(
  v.literal("confirmed"),
  v.literal("window_closed"),
  v.literal("instance_gone"),
  v.literal("start_failed"),
  v.literal("ended_on_phone"),
  v.literal("expired"),
  v.literal("device_revoked"),
);
export type ActivityEndReason = Infer<typeof activityEndReason>;

export const startProof = v.union(v.literal("awaited"), v.literal("proven"), v.literal("missed"));

export const liveActivityPhase = v.union(
  v.object({
    kind: v.literal("starting"),
    outboxId: v.id("notificationOutbox"),
    since: v.number(),
  }),
  v.object({ kind: v.literal("started"), acceptedAt: v.number(), proof: startProof }),
  v.object({
    kind: v.literal("live"),
    acceptedAt: v.number(),
    updateToken: v.string(),
  }),
  v.object({ kind: v.literal("ended"), at: v.number(), reason: activityEndReason }),
);
export type LiveActivityPhase = Infer<typeof liveActivityPhase>;

export const digestStatus = v.union(v.literal("pending"), v.literal("done"), v.literal("failed"));
export type DigestStatus = Infer<typeof digestStatus>;

export const digestSource = v.union(v.literal("claude"), v.literal("template"));
export type DigestSource = Infer<typeof digestSource>;

export const messageSender = v.union(v.literal("caregiver"), v.literal("senior"));

export const lifeCategory = v.union(
  v.literal("person"),
  v.literal("place"),
  v.literal("doctor"),
  v.literal("habit"),
  v.literal("interest"),
  v.literal("preference"),
  v.literal("other"),
);

export type LifeCategory = Infer<typeof lifeCategory>;

export const LIFE_CATEGORIES: readonly string[] = lifeCategory.members.map((m) => m.value);

export const wallSetting = v.union(
  v.object({ show: v.literal("always") }),
  v.object({ show: v.literal("until"), date: v.string() }),
  v.object({ show: v.literal("on"), date: v.string() }),
);
export type WallSetting = Infer<typeof wallSetting>;

export const nowPin = v.object({ from: v.string(), to: v.union(v.string(), v.null()) });
export type NowPin = Infer<typeof nowPin>;

export const storedNowPin = nowPin.extend({ pinnedAt: v.number() });
export type StoredNowPin = Infer<typeof storedNowPin>;

export const memorySource = v.union(v.literal("caregiver"), v.literal("senior"));

export const questionOutcome = v.union(
  v.literal("answered"),
  v.literal("routed"),
  v.literal("unsure"),
);
export type QuestionOutcome = Infer<typeof questionOutcome>;

export const listActorKind = v.union(v.literal("senior"), v.literal("caregiver"));
export type ListActorKind = Infer<typeof listActorKind>;

export const agentRequestStatus = v.union(
  v.literal("queued"),
  v.literal("running"),
  v.literal("succeeded"),
  v.literal("failed"),
  v.literal("cancelled"),
);
export type AgentRequestStatus = Infer<typeof agentRequestStatus>;

export const toolCall = v.object({
  toolUseId: v.string(),
  name: v.string(),
  input: v.string(),
});
export type ToolCall = Infer<typeof toolCall>;

export const calendarConnectionStatus = v.union(
  v.literal("active"),
  v.literal("revoked"),
  v.literal("error"),
);
export type CalendarConnectionStatus = Infer<typeof calendarConnectionStatus>;

export const feedAppointment = v.object({
  title: v.string(),
  startsOn: v.string(),
  startTime: v.string(),
  durationMinutes: v.union(v.null(), v.number()),
  place: v.union(v.null(), v.string()),
});
export type FeedAppointment = Infer<typeof feedAppointment>;

export const feedItem = v.object({ key: v.string(), uid: v.string(), ...feedAppointment.fields });
export type FeedItem = Infer<typeof feedItem>;

export const calendarFeedContents = v.object({
  name: v.union(v.null(), v.string()),
  items: v.array(feedItem),
  through: v.string(),
  unreadUids: v.array(v.string()),
});
export type CalendarFeedContents = Infer<typeof calendarFeedContents>;

export const feedFailureCause = v.union(v.literal("link"), v.literal("empty"), v.literal("other"));
export type FeedFailureCause = Infer<typeof feedFailureCause>;

export const oauthPurpose = v.union(v.literal("calendar"), v.literal("mailbox"));
export type OAuthPurpose = Infer<typeof oauthPurpose>;

export const mailboxStatus = v.union(v.literal("active"), v.literal("revoked"), v.literal("error"));
export type MailboxStatus = Infer<typeof mailboxStatus>;

export const mailItemState = v.union(
  v.literal("queued"),
  v.literal("triaging"),
  v.literal("done"),
  v.literal("failed"),
  v.literal("waiting"),
);
export type MailItemState = Infer<typeof mailItemState>;

const appointmentKind = literals(...APPOINTMENT_KIND_NAMES);

export const proposed = v.object({ kind: appointmentKind, date: v.string(), time: v.string() });

export const appointment = v.object({
  kind: appointmentKind,
  date: v.string(),
  time: v.string(),
  durationMinutes: v.union(v.null(), v.number()),
});

export const appointmentRef = v.object({
  kind: appointmentKind,
  date: v.string(),
  time: v.union(v.null(), v.string()),
});

const appointmentDecision = v.union(v.null(), literals(...APPOINTMENT_DECISIONS));

const readSlot = v.object({ date: v.string(), time: v.union(v.null(), v.string()) });

export const appointmentReading = v.object({
  change: literals("new", "reschedule", "cancel"),
  kind: appointmentKind,
  when: v.union(v.null(), readSlot),
  previous: v.union(v.null(), readSlot),
});

export const mailVerdict = v.union(
  v.object({ kind: v.literal("ignore") }),
  v.object({
    kind: v.literal("appointment"),
    change: v.literal("new"),
    appointment,
    decision: appointmentDecision,
  }),
  v.object({
    kind: v.literal("appointment"),
    change: v.literal("reschedule"),
    previous: v.union(v.null(), appointmentRef),
    appointment,
    decision: appointmentDecision,
  }),
  v.object({
    kind: v.literal("appointment"),
    change: v.literal("cancel"),
    previous: appointmentRef,
    decision: appointmentDecision,
  }),
  v.object({ kind: v.literal("senior_info"), topic: literals(...INFO_TOPICS) }),
  v.object({
    kind: v.literal("needs_decision"),
    reason: literals(...DECISION_REASONS),
    doubt: v.optional(literals(...DOUBTS)),
  }),
  v.object({ kind: v.literal("suspicious"), suspicion: literals(...SUSPICIONS) }),
);

export const usage = v.object({
  inputTokens: v.number(),
  outputTokens: v.number(),
  cacheReadTokens: v.number(),
});

export const classifierRecord = v.object({ name: v.string(), usage });

export const jevAnswer = v.union(
  v.number(),
  v.object({ choice: v.string(), probability: v.number() }),
);

export const jevAnswers = v.record(v.string(), jevAnswer);

export const triaged = v.object({
  verdict: mailVerdict,
  summary: v.string(),
  rule: v.string(),
  reading: v.union(v.null(), appointmentReading),
  classifier: classifierRecord,
  answers: v.union(v.null(), jevAnswers),
});

export const icsEvent = v.object({
  method: literals("REQUEST", "CANCEL", "REPLY", "OTHER"),
  uid: v.string(),
  start: v.union(v.null(), v.object({ date: v.string(), time: v.string() })),
  durationMinutes: v.union(v.null(), v.number()),
  summary: v.string(),
  location: v.union(v.null(), v.string()),
  recurring: v.boolean(),
  sequence: v.number(),
});

export const appointmentDetails = v.object({
  durationMinutes: v.union(v.null(), v.number()),
  place: v.union(v.null(), v.string()),
});

export const mailSender = v.object({
  name: v.string(),
  address: v.string(),
  authenticated: v.boolean(),
});

export const calendarEventFact = v.object({
  eventId: v.string(),
  title: v.string(),
  date: v.string(),
  time: v.string(),
  durationMinutes: v.union(v.null(), v.number()),
  repeating: v.boolean(),
});

export const mailHeader = v.object({
  sender: mailSender,
  subject: v.string(),
  receivedAt: v.number(),
});

export const displayHeader = v.object({
  senderName: v.union(v.null(), v.string()),
  senderAddress: v.string(),
  senderVerified: v.boolean(),
  subject: v.string(),
  receivedDate: v.string(),
  receivedTime: v.string(),
});

export const verdictKind = v.union(
  ...mailVerdict.members
    .map((member) => member.fields.kind)
    .filter(
      (kind, index, kinds) => kinds.findIndex((other) => other.value === kind.value) === index,
    ),
);
export type VerdictKind = Infer<typeof verdictKind>;

export const phoneTarget = v.union(
  v.object({ kind: v.literal("entry"), entryId: v.id("lifeProfileEntries"), name: v.string() }),
  v.object({ kind: v.literal("office"), name: v.string() }),
);
export type PhoneTarget = Infer<typeof phoneTarget>;

export const phoneFinding = v.object({
  rule: v.string(),
  offer: v.union(
    v.null(),
    v.object({
      phone: v.string(),
      target: phoneTarget,
      previousPhone: v.union(v.null(), v.string()),
      saysChanged: v.boolean(),
    }),
  ),
});
export type PhoneFinding = Infer<typeof phoneFinding>;

const phoneOnEntry = v.object({
  phone: v.union(v.null(), v.string()),
  wall: v.union(v.null(), wallSetting),
  nowPin: v.union(v.null(), storedNowPin),
});
export type PhoneOnEntry = Infer<typeof phoneOnEntry>;

const entrySnapshot = v.object({
  ...phoneOnEntry.fields,
  category: lifeCategory,
  name: v.string(),
  details: v.union(v.null(), v.string()),
});
export type EntrySnapshot = Infer<typeof entrySnapshot>;

export const phoneOfferState = v.union(
  v.object({ kind: v.literal("pending") }),
  v.object({
    kind: v.literal("approved"),
    by: v.string(),
    at: v.number(),
    entryId: v.id("lifeProfileEntries"),
    before: v.union(v.null(), phoneOnEntry),
    after: entrySnapshot,
  }),
  v.object({ kind: v.literal("kept"), by: v.string(), at: v.number() }),
  v.object({ kind: v.literal("undone"), by: v.string(), at: v.number() }),
  v.object({
    kind: v.literal("superseded"),
    because: literals("newer_offer", "entry_changed"),
    at: v.number(),
  }),
);
export type PhoneOfferState = Infer<typeof phoneOfferState>;

export const mailEffectRecord = v.union(
  v.object({ kind: v.literal("event_added"), eventId: v.id("events") }),
  v.object({
    kind: v.literal("event_rescheduled"),
    eventId: v.id("events"),
    fromDate: v.string(),
    fromTime: v.string(),
  }),
  v.object({ kind: v.literal("event_cancelled"), eventId: v.id("events") }),
  v.object({ kind: v.literal("already_on_calendar"), eventId: v.id("events") }),
  v.object({ kind: v.literal("senior_note"), noteId: v.id("seniorNotes") }),
  v.object({
    kind: v.literal("told_caregivers"),
    pushed: v.boolean(),
  }),
  v.object({
    kind: v.literal("escalated"),
    reason: literals(...ESCALATION_REASONS),
    pushed: v.boolean(),
    eventId: v.optional(v.id("events")),
    proposed: v.optional(proposed),
  }),
  v.object({
    kind: v.literal("phone_offered"),
    offerId: v.id("phoneOffers"),
    pushed: v.boolean(),
  }),
);
export type MailEffectRecord = Infer<typeof mailEffectRecord>;

export const calendarSyncState = v.union(
  v.literal("queued"),
  v.literal("running"),
  v.literal("dirty"),
);

export const REPORTED_ACTIVITY_STATES = ["active", "stale", "ended", "dismissed"] as const;
export const reportedActivityState = v.union(
  ...REPORTED_ACTIVITY_STATES.map((state) => v.literal(state)),
);
export type ReportedActivityState = Infer<typeof reportedActivityState>;

export const reportedActivity = v.object({
  key: v.string(),
  token: v.union(v.string(), v.null()),
  state: reportedActivityState,
});
export type ReportedActivity = Infer<typeof reportedActivity>;

export const pushStateReport = v.object({
  liveActivityStart: v.optional(
    v.object({ token: v.union(v.string(), v.null()), enabled: v.boolean() }),
  ),
  activities: v.optional(v.array(reportedActivity)),
  widgetPush: v.optional(v.object({ token: v.union(v.string(), v.null()) })),
});
export type PushStateReport = Infer<typeof pushStateReport>;

export const reportedPushToken = v.object({ token: v.string() });

export const shownNumber = v.object({ entryId: v.id("lifeProfileEntries"), phone: v.string() });
export type ShownNumber = Infer<typeof shownNumber>;
