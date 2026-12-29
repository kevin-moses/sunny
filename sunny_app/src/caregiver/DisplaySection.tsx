import { SymbolView } from 'expo-symbols';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View } from 'react-native';

import type { HouseholdId, ProfileEntryId } from '../backend/convexApi';
import type { DayViewState } from '../day/useDayView';
import { colors } from '../theme/colors';
import { useTheme } from '../theme/ThemeProvider';
import { type } from '../theme/typography';
import {
  AddForm,
  CategoryChips,
  Chip,
  ChipGroup,
  DetailsText,
  EditableText,
  FIELD_MAX,
  LinkButton,
  PHONE_KEYBOARD,
  PhoneText,
  RowStatus,
  type AddField,
  type ChipOption,
} from './AboutComponents';
import { rowKey, type LifeCategory, type ProfileEntry } from './aboutFormat';
import { EmptyLine, Section, type Loaded } from './AboutSection';
import type { InlineEditor } from './useInlineEditor';
import { useNowPicture, type NowPictureState } from './useNowPicture';
import type { ProfileActions, ProfileActionState, WallChange } from './useProfileActions';
import { useWallView, type WallAnswer } from './useWallView';
import {
  dayChoices,
  displayName,
  displayRows,
  displayStatus,
  isPinned,
  nowPageContent,
  pictureLabel,
  pinLabel,
  whenLabel,
  type DatedShow,
  type DisplayRowData,
  type DisplayStatus,
  type WallEntry,
  type WallSetting,
} from './wallFormat';

type ShowChoice = WallSetting['show'] | 'hidden';

type NewKind = 'note' | 'number';

const SHOW_OPTIONS: readonly ChipOption<ShowChoice>[] = [
  { value: 'always', label: 'Always' },
  { value: 'until', label: 'Until a date' },
  { value: 'on', label: 'One day' },
  { value: 'hidden', label: 'Not shown' },
];

const KIND_OPTIONS: readonly ChipOption<NewKind>[] = [
  { value: 'note', label: 'Note' },
  { value: 'number', label: 'Phone number' },
];

const NEW_FIELDS: Record<NewKind, AddField[]> = {
  note: [
    {
      key: 'name',
      placeholder: 'Note, for example The elevator is broken',
      maxLength: FIELD_MAX.name,
      required: true,
    },
    {
      key: 'details',
      placeholder: 'More to say, for example Use the stairs',
      maxLength: FIELD_MAX.details,
      multiline: true,
      required: false,
    },
  ],
  number: [
    {
      key: 'name',
      placeholder: 'Whose number, for example Dr. Patel',
      maxLength: FIELD_MAX.name,
      required: true,
    },
    {
      key: 'phone',
      placeholder: 'Phone number',
      maxLength: FIELD_MAX.phone,
      keyboardType: PHONE_KEYBOARD,
      required: true,
    },
  ],
};

const PANEL_ASPECT_RATIO = 960 / 680;

function NowPagePicture({ state, label }: { state: NowPictureState; label: string }) {
  const { picture, status, retry } = state;
  if (status === 'failed') {
    return (
      <View style={styles.failed}>
        <Text style={[type.callout, styles.secondary]}>Could not load the picture.</Text>
        <LinkButton label="Try again" accessibilityLabel="Load the picture again" onPress={retry} />
      </View>
    );
  }
  if (picture === null) {
    return (
      <View
        accessible
        accessibilityLabel="Loading the picture of the Now page"
        style={[styles.picture, styles.placeholder]}
      >
        <ActivityIndicator color={colors.secondaryText} />
      </View>
    );
  }
  return (
    <Image
      accessible
      accessibilityRole="image"
      accessibilityLabel={label}
      accessibilityState={{ busy: status === 'loading' }}
      source={{ uri: picture.uri }}
      style={[
        styles.picture,
        { aspectRatio: picture.aspectRatio },
        status === 'loading' && styles.stale,
      ]}
    />
  );
}

function StatusLine({ status }: { status: DisplayStatus }) {
  return (
    <Text style={[type.callout, styles.status, status.serious ? styles.serious : styles.secondary]}>
      {status.text}
    </Text>
  );
}

function ShowControls({
  entry,
  today,
  busy,
  onChange,
  onHide,
}: {
  entry: WallEntry;
  today: string;
  busy: boolean;
  onChange: (change: WallChange) => void;
  onHide: () => void;
}) {
  const { wall, nowPin } = entry;
  const [choosing, setChoosing] = useState<DatedShow | null>(null);
  const shown = choosing ?? wall.show;
  const chosenDate = wall.show !== 'always' && wall.show === shown ? wall.date : null;
  const pinned = isPinned(nowPin, today);

  const choose = (choice: ShowChoice): void => {
    if (choice === 'until' || choice === 'on') {
      setChoosing(choice);
      return;
    }
    setChoosing(null);
    if (choice === 'hidden') onHide();
    else if (wall.show !== 'always') onChange({ wall: { show: 'always' } });
  };

  const chooseDay = (show: DatedShow, date: string): void => {
    if (date !== chosenDate) onChange({ wall: { show, date } });
  };

  return (
    <View style={styles.controls}>
      <ChipGroup
        label={`When ${entry.name} shows`}
        options={SHOW_OPTIONS}
        value={shown}
        disabled={busy}
        onChange={choose}
      />
      {shown !== 'always' && (
        <>
          <Text style={[type.caption, styles.secondary]}>
            {shown === 'until' ? 'Show until the end of' : 'Show only on'}
          </Text>
          <ChipGroup
            label={shown === 'until' ? 'Last day' : 'Day'}
            options={dayChoices(today, chosenDate).map(({ date, label }) => ({
              value: date,
              label,
            }))}
            value={chosenDate}
            disabled={busy}
            onChange={(date) => chooseDay(shown, date)}
          />
        </>
      )}
      {entry.phone !== null && (
        <View style={styles.pin}>
          <Chip
            role="switch"
            label={pinLabel(nowPin, today)}
            selected={pinned}
            disabled={busy}
            onPress={() => onChange({ nowPin: pinned ? null : { from: today, to: null } })}
          />
        </View>
      )}
    </View>
  );
}

function WhenButton({
  entry,
  label,
  expanded,
  onPress,
}: {
  entry: WallEntry;
  label: string;
  expanded: boolean;
  onPress: () => void;
}) {
  const { accentTextColor } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`When ${entry.name} shows: ${label}`}
      accessibilityState={{ expanded }}
      onPress={onPress}
      style={({ pressed }) => [styles.when, pressed && styles.pressed]}
    >
      <Text style={[type.button, styles.whenText, { color: accentTextColor }]}>{label}</Text>
      <SymbolView
        name={expanded ? 'chevron.up' : 'chevron.down'}
        size={12}
        tintColor={accentTextColor}
      />
    </Pressable>
  );
}

function DisplayRow({
  row: { entry, place },
  today,
  canEdit,
  editor,
  state,
  divided,
  expanded,
  onExpand,
  onChange,
  onHide,
}: {
  row: DisplayRowData;
  today: string;
  canEdit: boolean;
  editor: InlineEditor;
  state: ProfileActionState | undefined;
  divided: boolean;
  expanded: boolean;
  onExpand: (expanded: boolean) => void;
  onChange: (change: WallChange) => void;
  onHide: () => void;
}) {
  const when = whenLabel(entry.wall, today);
  const row = {
    canEdit,
    editor: {
      ...editor,
      toggle: (...args: Parameters<InlineEditor['toggle']>): void => {
        onExpand(true);
        editor.toggle(...args);
      },
    },
  };
  return (
    <View style={[styles.row, divided && styles.divider]}>
      <View style={styles.titleLine}>
        <View style={styles.name}>
          <EditableText
            row={row}
            place="display"
            target={{ kind: 'entryName', id: entry.id, current: entry.name }}
            text={entry.name}
            placeholder="Name"
            textStyle={type.bodyStrong}
            maxLength={FIELD_MAX.name}
            label={entry.phone === null ? 'Note' : 'Name'}
          />
        </View>
        {canEdit ? (
          <WhenButton
            entry={entry}
            label={when}
            expanded={expanded}
            onPress={() => onExpand(!expanded)}
          />
        ) : (
          <Text style={[type.button, styles.whenText, styles.secondary]}>{when}</Text>
        )}
      </View>
      {entry.phone === null ? (
        <DetailsText row={row} place="display" entry={entry} />
      ) : (
        <PhoneText row={row} place="display" entry={entry} />
      )}
      {place !== null && <Text style={[type.caption, styles.secondary]}>{place}</Text>}
      {canEdit && expanded && (
        <ShowControls
          entry={entry}
          today={today}
          busy={state?.status === 'working'}
          onChange={onChange}
          onHide={onHide}
        />
      )}
      <RowStatus
        unsaved={editor.unsaved.has(rowKey({ kind: 'entry', id: entry.id }))}
        state={state}
      />
    </View>
  );
}

function AddToDisplayForm({ actions }: { actions: ProfileActions }) {
  const [kind, setKind] = useState<NewKind>('note');
  const [category, setCategory] = useState<LifeCategory>('person');
  return (
    <AddForm
      header={
        <>
          <ChipGroup label="What to add" options={KIND_OPTIONS} value={kind} onChange={setKind} />
          {kind === 'number' && (
            <CategoryChips withPhoneOnly value={category} onChange={setCategory} />
          )}
        </>
      }
      fields={NEW_FIELDS[kind]}
      buttonLabel="Add to display"
      state={actions.states['add:display']}
      onSubmit={(v) =>
        actions.addToDisplay(
          kind === 'note'
            ? { category: 'other', name: v.name, details: v.details || undefined }
            : { category, name: v.name, phone: v.phone },
        )
      }
    />
  );
}

interface DisplaySectionProps {
  householdId: HouseholdId;
  seniorName: string | null;
  dayView: DayViewState;
  entries: Loaded<ProfileEntry[]>;
  canEdit: boolean;
  active: boolean;
  actions: ProfileActions;
  editor: InlineEditor;
  onHide: (entry: WallEntry) => void;
}

interface DisplayData {
  answer: WallAnswer;
  day: NonNullable<DayViewState['day']>;
  entries: ProfileEntry[];
}

export function DisplaySection({
  householdId,
  seniorName,
  dayView: { day, agenda, errorMessage, isOffline },
  entries,
  canEdit,
  active,
  actions,
  editor,
  onHide,
}: DisplaySectionProps) {
  const wall = useWallView(householdId);
  const [expandedId, setExpandedId] = useState<ProfileEntryId | null>(null);
  const { answer } = wall;
  const page = useMemo(
    () =>
      answer === null || answer.view.display === null || day === null
        ? null
        : nowPageContent(day, agenda, answer.view),
    [answer, day, agenda],
  );
  const picture = useNowPicture(householdId, page === null ? null : JSON.stringify(page), active);
  const state: Loaded<DisplayData> = {
    data:
      answer === null || day === null || entries.data === undefined
        ? undefined
        : { answer, day, entries: entries.data },
    error: wall.errorMessage ?? entries.error ?? errorMessage,
  };

  const expand = (id: ProfileEntryId, expanded: boolean): void => {
    if (!expanded) editor.close(undefined, 'display');
    setExpandedId(expanded ? id : null);
  };

  return (
    <Section
      title={`On ${displayName(seniorName)}`}
      state={state}
      form={canEdit && <AddToDisplayForm actions={actions} />}
    >
      {(data) => {
        const rows = displayRows(data.entries, data.answer.view);
        const status = displayStatus({
          ...data.answer,
          changePending: wall.changePending,
          pictured: picture.picture !== null,
          phoneOffline: isOffline,
          day: data.day,
          seniorName,
        });
        return (
          <>
            {page !== null && <NowPagePicture state={picture} label={pictureLabel(page)} />}
            <StatusLine status={status} />
            {rows.length === 0 && <EmptyLine text="No notes or phone numbers yet." />}
            {rows.map((row, i) => (
              <DisplayRow
                key={row.entry.id}
                row={row}
                today={data.day.localDate}
                canEdit={canEdit}
                editor={editor}
                state={actions.states[rowKey({ kind: 'entry', id: row.entry.id })]}
                divided={i > 0}
                expanded={expandedId === row.entry.id}
                onExpand={(expanded) => expand(row.entry.id, expanded)}
                onChange={(change) => void actions.changeWall(row.entry.id, change)}
                onHide={() => onHide(row.entry)}
              />
            ))}
          </>
        );
      }}
    </Section>
  );
}

const styles = StyleSheet.create({
  picture: {
    width: '100%',
    aspectRatio: PANEL_ASPECT_RATIO,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.separator,
    backgroundColor: colors.surface,
  },
  placeholder: { alignItems: 'center', justifyContent: 'center' },
  stale: { opacity: 0.5 },
  failed: { paddingHorizontal: 12, paddingTop: 8 },
  status: { paddingHorizontal: 12, paddingVertical: 8 },
  secondary: { color: colors.secondaryText },
  serious: { color: colors.seriousForeground },
  row: { gap: 4, minHeight: 44, paddingVertical: 10, paddingHorizontal: 12 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.separator },
  titleLine: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 12 },
  name: { flexGrow: 1, flexShrink: 1, flexBasis: 160 },
  when: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 44, flexShrink: 1 },
  whenText: { flexShrink: 1 },
  controls: { gap: 8, paddingVertical: 4 },
  pin: { flexDirection: 'row' },
  pressed: { opacity: 0.6 },
});
