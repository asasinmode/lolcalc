import { readFileSync } from 'node:fs';

const COMMIT_TYPES = ['feat', 'fix', 'perf', 'refactor', 'docs', 'test', 'build', 'ci', 'chore', 'style', 'revert'] as const;

const CONVENTIONAL_RE = new RegExp(`^(${COMMIT_TYPES.join('|')})(\\([a-zA-Z0-9._/-]+\\))?!?: .+`);
const GIT_SPECIAL_RE = /^(Merge |Revert "|(fixup|squash|amend)! )/;

interface ICommitMsgValidation {
	valid: boolean;
	subject: string;
}

function validateCommitMessage(rawMessage: string): ICommitMsgValidation {
	const subject =
		rawMessage
			.split(/\r?\n/)
			.map((line) => line.trim())
			.find((line) => line.length > 0 && !line.startsWith('#')) ?? '';

	const valid = CONVENTIONAL_RE.test(subject) || GIT_SPECIAL_RE.test(subject);
	return { valid, subject };
}

function main() {
	const msgFilePath = process.argv[2];
	if (!msgFilePath) {
		console.error('Usage: node scripts/checkCommitMsg.ts <commit-msg-file>');
		process.exit(1);
	}

	const rawMessage = readFileSync(msgFilePath, 'utf8');
	const { valid, subject } = validateCommitMessage(rawMessage);
	if (valid) {
		return;
	}

	console.error(
		[
			`Invalid commit message: "${subject}"`,
			'',
			'Expected Conventional Commits format: <type>[(<scope>)][!]: <description>',
			`Allowed types: ${COMMIT_TYPES.join(', ')}`,
			'Examples:',
			'  feat(champion): implement Corki passive',
			'  fix(item): Runaan bolt damage calculation',
			'  feat(data): update to patch 26.25',
			'  chore: release v0.1.0-alpha',
			'',
			'Use `git commit --no-verify` to bypass this check if needed.',
		].join('\n'),
	);
	process.exit(1);
}

main();
