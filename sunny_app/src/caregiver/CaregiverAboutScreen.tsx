import { useCallback, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useQueryWithStatus } from '../backend/convex';
import { api, type HouseholdId } from '../backend/convexApi';
import type { DayViewState } from '../day/useDayView';
import { colors } from '../theme/colors';
import { type } from '../theme/typography';
import { useReduceMotion } from '../theme/useReduceMotion';
import {
  AddForm,
  type AddField,
  CATEGORY_OPTIONS,
  ChipGroup,
  EntryRow,
  FactRow,
  FIELD_MAX,
  MessageRow,
  TopicRow,
} from './AboutComponents';
import {
  groupEntries,
  olderUnverifiedLine,
  rowKey,
  type LifeCategory,
  type ProfileEntry,
} from './aboutFormat';
import { EmptyLine, ListSection, loaded } from './AboutSection';
import { ScreenHeader } from './CaregiverComponents';
import { DisplaySection } from './DisplaySection';
import { undoHaptic } from './haptics';
import { useTabBarInset } from './tabBarInset';
import { UndoToast } from './UndoToast';
import { useInlineEditor } from './useInlineEditor';
import { useProfileActions, type ProfileActions } from './useProfileActions';
import { useUndoToast } from './useUndoToast';
import { displayName, displayTitle, whenLabel, type WallEntry } from './wallFormat';

interface CaregiverAboutScreenProps {
  householdId: HouseholdId;
  dayView: DayViewState;
  canEdit: boolean;
  active: boolean;
}

const ENTRY_FIELDS: AddField[] = [
  {
    key: 'name',
    placeholder: 'Name, for example Sarah',
    maxLength: FIELD_MAX.name,
    required: true,
  },
  {
    key: 'details',
    placeholder: 'Details, for example her daughter, lives nearby',
    maxLength: FIELD_MAX.details,
    multiline: true,
    required: false,
  },
];

const TOPIC_FIELDS: AddField[] = [
  { key: 'topic', placeholder: 'If asked about...', maxLength: FIELD_MAX.topic, required: true },
  {
    key: 'guidance',
    placeholder: 'How Sunny should answer',
    maxLength: FIELD_MAX.guidance,
    multiline: true,
    required: true,
  },
];

const FACT_FIELDS: AddField[] = [
  {
    key: 'fact',
    placeholder: 'Something Sunny should know',
    maxLength: FIELD_MAX.fact,
    required: true,
  },
];

function messageFields(name: string): AddField[] {
  return [
    {
      key: 'body',
      placeholder: `A message for ${name}`,
      maxLength: FIELD_MAX.message,
      multiline: true,
      returnAddsLine: true,
      required: true,
    },
  ];
}

function AddEntryForm({ actions }: { actions: ProfileActions }) {
  const [category, setCategory] = useState<LifeCategory>('person');
  return (
    <AddForm
      header={<ChipGroup options={CATEGORY_OPTIONS} value={category} onChange={setCategory} />}
      fields={ENTRY_FIELDS}
      buttonLabel="Add"
      state={actions.states['add:entry']}
      onSubmit={(v) =>
        actions.addEntry('entry', { category, name: v.name, details: v.details || undefined })
      }
    />
  );
}

export function CaregiverAboutScreen({
  householdId,
  dayView,
  canEdit,
  active,
}: CaregiverAboutScreenProps) {
  const insets = useSafeAreaInsets();
  const tabBarInset = useTabBarInset();
  const reduceMotion = useReduceMotion();
  const seniorName = dayView.day?.seniorPreferredName ?? null;
  const today = dayView.day?.localDate ?? null;
  const actions = useProfileActions(householdId);
  const { changeWall } = actions;
  const editor = useInlineEditor(actions.saveField);
  const args = { householdId };
  const entries = loaded(useQueryWithStatus(api.profile.listEntries, args));
  const topics = loaded(useQueryWithStatus(api.profile.listTopics, args));
  const memory = loaded(useQueryWithStatus(api.profile.listMemory, args));
  const messages = loaded(useQueryWithStatus(api.profile.listMessages, args));
  const facts = { data: memory.data?.facts, error: memory.error };
  const olderUnverified = memory.data?.olderUnverified ?? 0;
  const name = seniorName ?? 'them';
  const rowProps = { canEdit, editor, onRemove: actions.remove };
  const { id: hidden, show: showToast, dismiss: dismissToast } = useUndoToast<WallEntry>();
  const { close: closeEditor } = editor;

  const hide = useCallback(
    (entry: WallEntry): void => {
      closeEditor();
      void changeWall(entry.id, { wall: null }).then((saved) => {
        if (saved) showToast(entry);
      });
    },
    [changeWall, closeEditor, showToast],
  );

  const undoHide = (entry: WallEntry): void => {
    undoHaptic();
    dismissToast();
    const { id, wall, nowPin } = entry;
    void changeWall(id, nowPin === null ? { wall } : { wall, nowPin });
  };

  const showOnDisplay = (entry: ProfileEntry): void => {
    if (hidden?.id === entry.id) dismissToast();
    void changeWall(entry.id, { wall: { show: 'always' } });
  };

  const displayCaption = ({ wall }: ProfileEntry): string | null =>
    wall === null || today === null
      ? null
      : `${displayTitle(seniorName)}: ${whenLabel(wall, today)}`;

  return (
    <View style={styles.fill}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={[
          styles.content,
          { paddingTop: insets.top + 8, paddingBottom: tabBarInset },
        ]}
      >
        <ScreenHeader
          title={seniorName === null ? 'About' : `About ${seniorName}`}
          subtitle="What Sunny knows when you talk"
        />
        {!canEdit && (
          <Text style={[type.callout, styles.note]}>
            Viewers can read this but cannot change it.
          </Text>
        )}
        <DisplaySection
          householdId={householdId}
          seniorName={seniorName}
          dayView={dayView}
          entries={entries}
          canEdit={canEdit}
          active={active}
          actions={actions}
          editor={editor}
          onHide={hide}
        />
        <ListSection
          title="People and places"
          state={entries}
          emptyText={`Add the people, places and routines Sunny should know about ${name}.`}
          form={canEdit && <AddEntryForm actions={actions} />}
        >
          {(data) =>
            groupEntries(data).map((group) => (
              <View key={group.category} style={styles.group}>
                <Text accessibilityRole="header" style={[type.headline, styles.groupTitle]}>
                  {group.title}
                </Text>
                {group.entries.map((entry, i) => (
                  <EntryRow
                    key={entry.id}
                    entry={entry}
                    display={{ caption: displayCaption(entry), onShow: showOnDisplay }}
                    state={actions.states[rowKey({ kind: 'entry', id: entry.id })]}
                    divided={i > 0}
                    {...rowProps}
                  />
                ))}
              </View>
            ))
          }
        </ListSection>
        <ListSection
          title="Hard questions"
          state={topics}
          emptyText="Tell Sunny how to answer questions that are hard to answer, such as about someone who has died."
          form={
            canEdit && (
              <AddForm
                fields={TOPIC_FIELDS}
                buttonLabel="Add"
                state={actions.states['add:topic']}
                onSubmit={(v) => actions.addTopic({ topic: v.topic, guidance: v.guidance })}
              />
            )
          }
        >
          {(data) =>
            data.map((topic, i) => (
              <TopicRow
                key={topic.id}
                topic={topic}
                state={actions.states[rowKey({ kind: 'topic', id: topic.id })]}
                divided={i > 0}
                {...rowProps}
              />
            ))
          }
        </ListSection>
        <ListSection
          title="What Sunny remembers"
          state={facts}
          emptyText={`Nothing yet. Facts ${name} mentions to Sunny show up here for you to confirm.`}
          form={
            canEdit && (
              <AddForm
                fields={FACT_FIELDS}
                buttonLabel="Add"
                state={actions.states['add:fact']}
                onSubmit={(v) => actions.addFact(v.fact)}
              />
            )
          }
        >
          {(data) => (
            <>
              {data.map((fact, i) => (
                <FactRow
                  key={fact.id}
                  fact={fact}
                  seniorName={seniorName}
                  onVerify={actions.verifyFact}
                  state={actions.states[rowKey({ kind: 'fact', id: fact.id })]}
                  divided={i > 0}
                  {...rowProps}
                />
              ))}
              {olderUnverified > 0 && (
                <EmptyLine text={olderUnverifiedLine(olderUnverified, name)} />
              )}
            </>
          )}
        </ListSection>
        <ListSection
          title="Messages"
          state={messages}
          emptyText={`No messages yet. A message you send here is something Sunny can read to ${name}.`}
          form={
            canEdit && (
              <AddForm
                fields={messageFields(name)}
                buttonLabel="Send"
                state={actions.states['add:message']}
                onSubmit={(v) => actions.sendMessage(v.body)}
              />
            )
          }
        >
          {(data) =>
            [...data]
              .reverse()
              .map((message, i) => (
                <MessageRow key={message.id} message={message} divided={i > 0} />
              ))
          }
        </ListSection>
      </ScrollView>
      {hidden !== null && (
        <UndoToast
          key={hidden.id}
          message={`Taken off ${displayName(seniorName)}`}
          bottom={tabBarInset}
          reduceMotion={reduceMotion}
          onUndo={() => undoHide(hidden)}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { paddingHorizontal: 24, gap: 32 },
  group: { gap: 2 },
  groupTitle: { paddingTop: 4, paddingHorizontal: 12 },
  note: { color: colors.secondaryText, marginTop: -16 },
});
