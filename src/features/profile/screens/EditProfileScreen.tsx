import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useSession } from '@/features/auth/session';
import { makeStyles, spacing, useTheme } from '@/shared/theme';
import { Avatar, Button, Card, Icon, ScreenScroll, Text, TextField } from '@/shared/ui';
import { MAX_BIO_LENGTH, MAX_NAME_LENGTH, useAppStore } from '@/store';
import {
  checkUsername,
  claimUsername,
  normalizeUsername,
  suggestUsername,
  USERNAME_MAX,
  UsernameError,
  usernameProblem,
  type UsernameStatus,
} from '../username';

type Check = { name: string; status: UsernameStatus | 'checking' | 'offline' };

/** Name, @username and bio. The name and bio save on this phone and back up; the username is claimed online. */
export function EditProfileScreen() {
  const styles = useStyles();
  const session = useSession();
  const profile = useAppStore((s) => s.profile);
  const setDisplayName = useAppStore((s) => s.setDisplayName);
  const setBio = useAppStore((s) => s.setBio);

  const [name, setName] = useState(profile.name ?? '');
  const [bio, setBioDraft] = useState(profile.bio ?? '');
  const [username, setUsername] = useState(profile.username ?? suggestUsername(profile.name) ?? '');
  const [check, setCheck] = useState<Check>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();

  const signedIn = !!session;
  const wanted = normalizeUsername(username);
  const problem = wanted ? usernameProblem(wanted) : undefined;
  const changingUsername = signedIn && !!wanted && wanted !== profile.username;

  // Ask the server once typing pauses. Only the latest answer counts.
  useEffect(() => {
    if (!changingUsername || problem) return;
    let current = true;
    const timer = setTimeout(() => {
      setCheck({ name: wanted, status: 'checking' });
      checkUsername(wanted)
        .then((status) => current && setCheck({ name: wanted, status }))
        .catch(() => current && setCheck({ name: wanted, status: 'offline' }));
    }, 400);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [wanted, changingUsername, problem]);

  const status = check?.name === wanted ? check.status : undefined;
  const usernameError =
    problem ??
    (status === 'taken'
      ? 'Someone already has that name.'
      : status === 'reserved'
        ? 'That name is reserved.'
        : status === 'invalid'
          ? 'Use 3–20 letters, numbers, dots or underscores.'
          : undefined);
  const usernameHint = !changingUsername
    ? profile.username
      ? 'Your profile link. You can change it once a month.'
      : undefined
    : status === 'available'
      ? `@${wanted} is free.`
      : status === 'checking'
        ? 'Checking…'
        : status === 'offline'
          ? 'Couldn’t check right now. We’ll try when you save.'
          : undefined;
  const blocked = changingUsername && (!!usernameError || status === 'checking');

  const save = async () => {
    setError(undefined);
    setSaving(true);
    try {
      if (changingUsername) await claimUsername(wanted);
      setDisplayName(name);
      setBio(bio);
      router.back();
    } catch (e) {
      setError(e instanceof UsernameError ? e.message : 'Couldn’t save. Try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ScreenScroll contentStyle={styles.content}>
      <View style={styles.avatar}>
        <Avatar name={name || wanted || '?'} seed={profile.username ?? (wanted || name || 'you')} size={96} />
      </View>

      <TextField
        label="Name"
        value={name}
        onChangeText={setName}
        placeholder="What friends call you"
        autoCapitalize="words"
        autoComplete="name"
        maxLength={MAX_NAME_LENGTH}
      />

      {signedIn ? (
        <TextField
          label="Username"
          icon="at"
          value={username}
          onChangeText={(text) => setUsername(text.replace(/\s/g, ''))}
          placeholder="yourname"
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="username"
          maxLength={USERNAME_MAX + 1}
          error={changingUsername ? usernameError : undefined}
          hint={usernameHint}
        />
      ) : (
        <SignInForUsername />
      )}

      <TextField
        label="Bio"
        value={bio}
        onChangeText={setBioDraft}
        placeholder="Cafés first, sights later"
        multiline
        maxLength={MAX_BIO_LENGTH}
        hint={`${bio.trim().length}/${MAX_BIO_LENGTH}`}
      />

      <Text variant="caption" color="textSubtle">
        {signedIn
          ? 'Your name, username and bio are public: anyone with your profile link can see them. Your saves stay private.'
          : 'Your name is shown to friends on trips and vaults you share.'}
      </Text>

      {error ? (
        <Text variant="callout" color="danger">
          {error}
        </Text>
      ) : null}

      <Button title="Save" onPress={save} loading={saving} disabled={blocked || saving} />
    </ScreenScroll>
  );
}

function SignInForUsername() {
  const styles = useStyles();
  const { colors } = useTheme();
  return (
    <Card style={styles.signIn}>
      <View style={styles.row}>
        <Icon name="at" size={20} color={colors.primary} />
        <Text variant="bodyStrong" style={styles.flex}>
          Get your @username
        </Text>
      </View>
      <Text variant="caption">Sign in to pick a username and get a profile link you can share.</Text>
      <Button
        title="Sign in"
        variant="secondary"
        size="md"
        onPress={() => router.push({ pathname: '/sign-in', params: { next: '/edit-profile' } })}
      />
    </Card>
  );
}

const useStyles = makeStyles(() => ({
  content: { gap: spacing.lg, paddingTop: spacing.lg },
  avatar: { alignItems: 'center', paddingBottom: spacing.sm },
  signIn: { gap: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  flex: { flex: 1 },
}));
