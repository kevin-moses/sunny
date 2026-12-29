import { StyleSheet, TextInput, type TextInputProps } from 'react-native';

import { FORM_WIDTH, GRID, night, ROUNDED_FONT } from '../theme/colors';
import { useTheme } from '../theme/ThemeProvider';

interface FormInputProps extends Omit<TextInputProps, 'style'> {
  code?: boolean;
}

export function FormInput({ code = false, ...input }: FormInputProps) {
  const theme = useTheme();
  return (
    <TextInput
      placeholderTextColor={night.placeholder}
      selectionColor={theme.accentColor}
      keyboardAppearance="dark"
      style={[styles.input, code && styles.code, { borderRadius: theme.cornerRadius }]}
      {...input}
    />
  );
}

const styles = StyleSheet.create({
  input: {
    ...FORM_WIDTH,
    alignSelf: 'stretch',
    padding: 4 * GRID,
    fontFamily: ROUNDED_FONT,
    fontSize: 24,
    color: night.text,
    backgroundColor: night.backing,
    borderWidth: 1,
    borderColor: night.outline,
  },
  code: { fontFamily: 'Menlo', fontSize: 34, fontWeight: '600', textAlign: 'center' },
});
