/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as agent from "../agent.js";
import type * as agentRequests from "../agentRequests.js";
import type * as agentRuntime from "../agentRuntime.js";
import type * as apns from "../apns.js";
import type * as apnsTokens from "../apnsTokens.js";
import type * as calendar from "../calendar.js";
import type * as calendarFanOut from "../calendarFanOut.js";
import type * as calendarFeeds from "../calendarFeeds.js";
import type * as calendarPush from "../calendarPush.js";
import type * as crons from "../crons.js";
import type * as delivery from "../delivery.js";
import type * as deviceApi from "../deviceApi.js";
import type * as deviceFrame from "../deviceFrame.js";
import type * as digest from "../digest.js";
import type * as gmail from "../gmail.js";
import type * as googleCalendar from "../googleCalendar.js";
import type * as googleGrant from "../googleGrant.js";
import type * as googleOauth from "../googleOauth.js";
import type * as households from "../households.js";
import type * as http from "../http.js";
import type * as instances from "../instances.js";
import type * as lib_access from "../lib/access.js";
import type * as lib_agentBriefing from "../lib/agentBriefing.js";
import type * as lib_agentConfig from "../lib/agentConfig.js";
import type * as lib_agentContext from "../lib/agentContext.js";
import type * as lib_agentFingerprint from "../lib/agentFingerprint.js";
import type * as lib_agentHistory from "../lib/agentHistory.js";
import type * as lib_agentMailTools from "../lib/agentMailTools.js";
import type * as lib_agentRequestState from "../lib/agentRequestState.js";
import type * as lib_agentSetupTools from "../lib/agentSetupTools.js";
import type * as lib_agentTools from "../lib/agentTools.js";
import type * as lib_anytime from "../lib/anytime.js";
import type * as lib_apnsPayload from "../lib/apnsPayload.js";
import type * as lib_audit from "../lib/audit.js";
import type * as lib_base64 from "../lib/base64.js";
import type * as lib_blindPhone from "../lib/blindPhone.js";
import type * as lib_calendarLinks from "../lib/calendarLinks.js";
import type * as lib_calendarSync from "../lib/calendarSync.js";
import type * as lib_caregiverNumbers from "../lib/caregiverNumbers.js";
import type * as lib_chatPosts from "../lib/chatPosts.js";
import type * as lib_comingUp from "../lib/comingUp.js";
import type * as lib_confirmRule from "../lib/confirmRule.js";
import type * as lib_contentHash from "../lib/contentHash.js";
import type * as lib_conversationLog from "../lib/conversationLog.js";
import type * as lib_delivery from "../lib/delivery.js";
import type * as lib_deviceState from "../lib/deviceState.js";
import type * as lib_deviceToken from "../lib/deviceToken.js";
import type * as lib_deviceWording from "../lib/deviceWording.js";
import type * as lib_digestFacts from "../lib/digestFacts.js";
import type * as lib_digestMail from "../lib/digestMail.js";
import type * as lib_digestPost from "../lib/digestPost.js";
import type * as lib_digestText from "../lib/digestText.js";
import type * as lib_displayFetches from "../lib/displayFetches.js";
import type * as lib_doseLimits from "../lib/doseLimits.js";
import type * as lib_dueTask from "../lib/dueTask.js";
import type * as lib_earlierEvents from "../lib/earlierEvents.js";
import type * as lib_errors from "../lib/errors.js";
import type * as lib_escalation from "../lib/escalation.js";
import type * as lib_eventLimits from "../lib/eventLimits.js";
import type * as lib_eventNotices from "../lib/eventNotices.js";
import type * as lib_eventTitles from "../lib/eventTitles.js";
import type * as lib_feedSync from "../lib/feedSync.js";
import type * as lib_firstMatch from "../lib/firstMatch.js";
import type * as lib_fonts_frameFontData from "../lib/fonts/frameFontData.js";
import type * as lib_frame from "../lib/frame.js";
import type * as lib_frameIcons from "../lib/frameIcons.js";
import type * as lib_framePacked from "../lib/framePacked.js";
import type * as lib_framePng from "../lib/framePng.js";
import type * as lib_frameRaster from "../lib/frameRaster.js";
import type * as lib_frameText from "../lib/frameText.js";
import type * as lib_gmailApi from "../lib/gmailApi.js";
import type * as lib_google from "../lib/google.js";
import type * as lib_googleEvent from "../lib/googleEvent.js";
import type * as lib_googleGrant from "../lib/googleGrant.js";
import type * as lib_googleTokens from "../lib/googleTokens.js";
import type * as lib_householdList from "../lib/householdList.js";
import type * as lib_householdSettings from "../lib/householdSettings.js";
import type * as lib_http from "../lib/http.js";
import type * as lib_httpResponse from "../lib/httpResponse.js";
import type * as lib_icalFeed from "../lib/icalFeed.js";
import type * as lib_icsFile from "../lib/icsFile.js";
import type * as lib_jevClient from "../lib/jevClient.js";
import type * as lib_jevConfidence from "../lib/jevConfidence.js";
import type * as lib_jevFailure from "../lib/jevFailure.js";
import type * as lib_jevQuestions from "../lib/jevQuestions.js";
import type * as lib_leavePlan from "../lib/leavePlan.js";
import type * as lib_leaving from "../lib/leaving.js";
import type * as lib_liveActivity from "../lib/liveActivity.js";
import type * as lib_liveActivitySync from "../lib/liveActivitySync.js";
import type * as lib_mailAppointments from "../lib/mailAppointments.js";
import type * as lib_mailBody from "../lib/mailBody.js";
import type * as lib_mailConstants from "../lib/mailConstants.js";
import type * as lib_mailDates from "../lib/mailDates.js";
import type * as lib_mailEffects from "../lib/mailEffects.js";
import type * as lib_mailEventDetails from "../lib/mailEventDetails.js";
import type * as lib_mailFacts from "../lib/mailFacts.js";
import type * as lib_mailFailure from "../lib/mailFailure.js";
import type * as lib_mailGate from "../lib/mailGate.js";
import type * as lib_mailJudge from "../lib/mailJudge.js";
import type * as lib_mailLinks from "../lib/mailLinks.js";
import type * as lib_mailParse from "../lib/mailParse.js";
import type * as lib_mailPolicy from "../lib/mailPolicy.js";
import type * as lib_mailPool from "../lib/mailPool.js";
import type * as lib_mailProse from "../lib/mailProse.js";
import type * as lib_mailQueue from "../lib/mailQueue.js";
import type * as lib_mailReading from "../lib/mailReading.js";
import type * as lib_mailSituation from "../lib/mailSituation.js";
import type * as lib_mailSummary from "../lib/mailSummary.js";
import type * as lib_mailTrust from "../lib/mailTrust.js";
import type * as lib_mailTypes from "../lib/mailTypes.js";
import type * as lib_mailbox from "../lib/mailbox.js";
import type * as lib_managedAgents from "../lib/managedAgents.js";
import type * as lib_memoryLimits from "../lib/memoryLimits.js";
import type * as lib_movedEvent from "../lib/movedEvent.js";
import type * as lib_nowPage from "../lib/nowPage.js";
import type * as lib_numbersSaid from "../lib/numbersSaid.js";
import type * as lib_oauthFlow from "../lib/oauthFlow.js";
import type * as lib_occurrences from "../lib/occurrences.js";
import type * as lib_offCalendar from "../lib/offCalendar.js";
import type * as lib_phoneJudge from "../lib/phoneJudge.js";
import type * as lib_phoneNumbers from "../lib/phoneNumbers.js";
import type * as lib_phoneOfferEffects from "../lib/phoneOfferEffects.js";
import type * as lib_phoneOfferText from "../lib/phoneOfferText.js";
import type * as lib_phoneOffers from "../lib/phoneOffers.js";
import type * as lib_phoneRuns from "../lib/phoneRuns.js";
import type * as lib_phoneTimeline from "../lib/phoneTimeline.js";
import type * as lib_profileReads from "../lib/profileReads.js";
import type * as lib_schedule from "../lib/schedule.js";
import type * as lib_secretBox from "../lib/secretBox.js";
import type * as lib_seniorMemory from "../lib/seniorMemory.js";
import type * as lib_seniorNotes from "../lib/seniorNotes.js";
import type * as lib_serviceHolds from "../lib/serviceHolds.js";
import type * as lib_shownWall from "../lib/shownWall.js";
import type * as lib_taskDraft from "../lib/taskDraft.js";
import type * as lib_taskSteps from "../lib/taskSteps.js";
import type * as lib_text from "../lib/text.js";
import type * as lib_time from "../lib/time.js";
import type * as lib_today from "../lib/today.js";
import type * as lib_toolInput from "../lib/toolInput.js";
import type * as lib_trustedSenders from "../lib/trustedSenders.js";
import type * as lib_twilio from "../lib/twilio.js";
import type * as lib_upcomingTasks from "../lib/upcomingTasks.js";
import type * as lib_validators from "../lib/validators.js";
import type * as lib_voiceDoses from "../lib/voiceDoses.js";
import type * as lib_voiceRouting from "../lib/voiceRouting.js";
import type * as lib_voiceTasks from "../lib/voiceTasks.js";
import type * as lib_wall from "../lib/wall.js";
import type * as lib_wallData from "../lib/wallData.js";
import type * as lib_wallQuestions from "../lib/wallQuestions.js";
import type * as lib_wallRefresh from "../lib/wallRefresh.js";
import type * as lib_widgetRefresh from "../lib/widgetRefresh.js";
import type * as lists from "../lists.js";
import type * as liveActivity from "../liveActivity.js";
import type * as mailTriage from "../mailTriage.js";
import type * as pairing from "../pairing.js";
import type * as phone from "../phone.js";
import type * as phoneOffers from "../phoneOffers.js";
import type * as phonePush from "../phonePush.js";
import type * as profile from "../profile.js";
import type * as scheduler from "../scheduler.js";
import type * as serviceHolds from "../serviceHolds.js";
import type * as sms from "../sms.js";
import type * as tasks from "../tasks.js";
import type * as voice from "../voice.js";
import type * as wall from "../wall.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  agent: typeof agent;
  agentRequests: typeof agentRequests;
  agentRuntime: typeof agentRuntime;
  apns: typeof apns;
  apnsTokens: typeof apnsTokens;
  calendar: typeof calendar;
  calendarFanOut: typeof calendarFanOut;
  calendarFeeds: typeof calendarFeeds;
  calendarPush: typeof calendarPush;
  crons: typeof crons;
  delivery: typeof delivery;
  deviceApi: typeof deviceApi;
  deviceFrame: typeof deviceFrame;
  digest: typeof digest;
  gmail: typeof gmail;
  googleCalendar: typeof googleCalendar;
  googleGrant: typeof googleGrant;
  googleOauth: typeof googleOauth;
  households: typeof households;
  http: typeof http;
  instances: typeof instances;
  "lib/access": typeof lib_access;
  "lib/agentBriefing": typeof lib_agentBriefing;
  "lib/agentConfig": typeof lib_agentConfig;
  "lib/agentContext": typeof lib_agentContext;
  "lib/agentFingerprint": typeof lib_agentFingerprint;
  "lib/agentHistory": typeof lib_agentHistory;
  "lib/agentMailTools": typeof lib_agentMailTools;
  "lib/agentRequestState": typeof lib_agentRequestState;
  "lib/agentSetupTools": typeof lib_agentSetupTools;
  "lib/agentTools": typeof lib_agentTools;
  "lib/anytime": typeof lib_anytime;
  "lib/apnsPayload": typeof lib_apnsPayload;
  "lib/audit": typeof lib_audit;
  "lib/base64": typeof lib_base64;
  "lib/blindPhone": typeof lib_blindPhone;
  "lib/calendarLinks": typeof lib_calendarLinks;
  "lib/calendarSync": typeof lib_calendarSync;
  "lib/caregiverNumbers": typeof lib_caregiverNumbers;
  "lib/chatPosts": typeof lib_chatPosts;
  "lib/comingUp": typeof lib_comingUp;
  "lib/confirmRule": typeof lib_confirmRule;
  "lib/contentHash": typeof lib_contentHash;
  "lib/conversationLog": typeof lib_conversationLog;
  "lib/delivery": typeof lib_delivery;
  "lib/deviceState": typeof lib_deviceState;
  "lib/deviceToken": typeof lib_deviceToken;
  "lib/deviceWording": typeof lib_deviceWording;
  "lib/digestFacts": typeof lib_digestFacts;
  "lib/digestMail": typeof lib_digestMail;
  "lib/digestPost": typeof lib_digestPost;
  "lib/digestText": typeof lib_digestText;
  "lib/displayFetches": typeof lib_displayFetches;
  "lib/doseLimits": typeof lib_doseLimits;
  "lib/dueTask": typeof lib_dueTask;
  "lib/earlierEvents": typeof lib_earlierEvents;
  "lib/errors": typeof lib_errors;
  "lib/escalation": typeof lib_escalation;
  "lib/eventLimits": typeof lib_eventLimits;
  "lib/eventNotices": typeof lib_eventNotices;
  "lib/eventTitles": typeof lib_eventTitles;
  "lib/feedSync": typeof lib_feedSync;
  "lib/firstMatch": typeof lib_firstMatch;
  "lib/fonts/frameFontData": typeof lib_fonts_frameFontData;
  "lib/frame": typeof lib_frame;
  "lib/frameIcons": typeof lib_frameIcons;
  "lib/framePacked": typeof lib_framePacked;
  "lib/framePng": typeof lib_framePng;
  "lib/frameRaster": typeof lib_frameRaster;
  "lib/frameText": typeof lib_frameText;
  "lib/gmailApi": typeof lib_gmailApi;
  "lib/google": typeof lib_google;
  "lib/googleEvent": typeof lib_googleEvent;
  "lib/googleGrant": typeof lib_googleGrant;
  "lib/googleTokens": typeof lib_googleTokens;
  "lib/householdList": typeof lib_householdList;
  "lib/householdSettings": typeof lib_householdSettings;
  "lib/http": typeof lib_http;
  "lib/httpResponse": typeof lib_httpResponse;
  "lib/icalFeed": typeof lib_icalFeed;
  "lib/icsFile": typeof lib_icsFile;
  "lib/jevClient": typeof lib_jevClient;
  "lib/jevConfidence": typeof lib_jevConfidence;
  "lib/jevFailure": typeof lib_jevFailure;
  "lib/jevQuestions": typeof lib_jevQuestions;
  "lib/leavePlan": typeof lib_leavePlan;
  "lib/leaving": typeof lib_leaving;
  "lib/liveActivity": typeof lib_liveActivity;
  "lib/liveActivitySync": typeof lib_liveActivitySync;
  "lib/mailAppointments": typeof lib_mailAppointments;
  "lib/mailBody": typeof lib_mailBody;
  "lib/mailConstants": typeof lib_mailConstants;
  "lib/mailDates": typeof lib_mailDates;
  "lib/mailEffects": typeof lib_mailEffects;
  "lib/mailEventDetails": typeof lib_mailEventDetails;
  "lib/mailFacts": typeof lib_mailFacts;
  "lib/mailFailure": typeof lib_mailFailure;
  "lib/mailGate": typeof lib_mailGate;
  "lib/mailJudge": typeof lib_mailJudge;
  "lib/mailLinks": typeof lib_mailLinks;
  "lib/mailParse": typeof lib_mailParse;
  "lib/mailPolicy": typeof lib_mailPolicy;
  "lib/mailPool": typeof lib_mailPool;
  "lib/mailProse": typeof lib_mailProse;
  "lib/mailQueue": typeof lib_mailQueue;
  "lib/mailReading": typeof lib_mailReading;
  "lib/mailSituation": typeof lib_mailSituation;
  "lib/mailSummary": typeof lib_mailSummary;
  "lib/mailTrust": typeof lib_mailTrust;
  "lib/mailTypes": typeof lib_mailTypes;
  "lib/mailbox": typeof lib_mailbox;
  "lib/managedAgents": typeof lib_managedAgents;
  "lib/memoryLimits": typeof lib_memoryLimits;
  "lib/movedEvent": typeof lib_movedEvent;
  "lib/nowPage": typeof lib_nowPage;
  "lib/numbersSaid": typeof lib_numbersSaid;
  "lib/oauthFlow": typeof lib_oauthFlow;
  "lib/occurrences": typeof lib_occurrences;
  "lib/offCalendar": typeof lib_offCalendar;
  "lib/phoneJudge": typeof lib_phoneJudge;
  "lib/phoneNumbers": typeof lib_phoneNumbers;
  "lib/phoneOfferEffects": typeof lib_phoneOfferEffects;
  "lib/phoneOfferText": typeof lib_phoneOfferText;
  "lib/phoneOffers": typeof lib_phoneOffers;
  "lib/phoneRuns": typeof lib_phoneRuns;
  "lib/phoneTimeline": typeof lib_phoneTimeline;
  "lib/profileReads": typeof lib_profileReads;
  "lib/schedule": typeof lib_schedule;
  "lib/secretBox": typeof lib_secretBox;
  "lib/seniorMemory": typeof lib_seniorMemory;
  "lib/seniorNotes": typeof lib_seniorNotes;
  "lib/serviceHolds": typeof lib_serviceHolds;
  "lib/shownWall": typeof lib_shownWall;
  "lib/taskDraft": typeof lib_taskDraft;
  "lib/taskSteps": typeof lib_taskSteps;
  "lib/text": typeof lib_text;
  "lib/time": typeof lib_time;
  "lib/today": typeof lib_today;
  "lib/toolInput": typeof lib_toolInput;
  "lib/trustedSenders": typeof lib_trustedSenders;
  "lib/twilio": typeof lib_twilio;
  "lib/upcomingTasks": typeof lib_upcomingTasks;
  "lib/validators": typeof lib_validators;
  "lib/voiceDoses": typeof lib_voiceDoses;
  "lib/voiceRouting": typeof lib_voiceRouting;
  "lib/voiceTasks": typeof lib_voiceTasks;
  "lib/wall": typeof lib_wall;
  "lib/wallData": typeof lib_wallData;
  "lib/wallQuestions": typeof lib_wallQuestions;
  "lib/wallRefresh": typeof lib_wallRefresh;
  "lib/widgetRefresh": typeof lib_widgetRefresh;
  lists: typeof lists;
  liveActivity: typeof liveActivity;
  mailTriage: typeof mailTriage;
  pairing: typeof pairing;
  phone: typeof phone;
  phoneOffers: typeof phoneOffers;
  phonePush: typeof phonePush;
  profile: typeof profile;
  scheduler: typeof scheduler;
  serviceHolds: typeof serviceHolds;
  sms: typeof sms;
  tasks: typeof tasks;
  voice: typeof voice;
  wall: typeof wall;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  rateLimiter: import("@convex-dev/rate-limiter/_generated/component.js").ComponentApi<"rateLimiter">;
  workflow: import("@convex-dev/workflow/_generated/component.js").ComponentApi<"workflow">;
  calendarSyncPool: import("@convex-dev/workpool/_generated/component.js").ComponentApi<"calendarSyncPool">;
  deliveryPool: import("@convex-dev/workpool/_generated/component.js").ComponentApi<"deliveryPool">;
  mailPool: import("@convex-dev/workpool/_generated/component.js").ComponentApi<"mailPool">;
};
