import { addVitePlugin, defineNuxtModule } from '@nuxt/kit';

const CSS_EXT_RE = /\.css(?:$|[?&])/;
const RAW_OR_URL_RE = /[?&](?:raw|url)\b/;
const VUE_QUERY_RE = /[?&]vue\b/;
const QUERY_OR_HASH_RE = /[?#].*$/;
const VLQ_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** work around LightningCSS emitting drifted CSS sourcemap line numbers after multiline unparsed/custom declarations (for example multiline linear-gradient, grid-template-columns, or box-shadow values). */
export default defineNuxtModule({
	meta: {
		name: 'dev-css-sourcemap',
	},
	setup(_options, nuxt) {
		if (!nuxt.options.dev || nuxt.options.vite.css?.transformer !== 'lightningcss') {
			return;
		}

		addVitePlugin(
			{
				name: 'lolcalc-dev-lightningcss-sourcemap-fix',
				enforce: 'pre',
				transform(code, id) {
					if (!CSS_EXT_RE.test(id) || id.startsWith('\0') || RAW_OR_URL_RE.test(id) || id.includes('/node_modules/') || id.includes('\\node_modules\\')) {
						return null;
					}

					const flattened = flattenMultilineDeclarations(code);
					if (flattened === null) {
						return null;
					}

					if (VUE_QUERY_RE.test(id)) {
						/* Returning map: null lets Vite keep @vitejs/plugin-vue's block.map intact instead of clearing the chain. */
						return {
							code: flattened,
							map: null,
						};
					}

					const cleanId = id.replace(QUERY_OR_HASH_RE, '');
					return {
						code: flattened,
						map: createLineIdentitySourceMap(cleanId, code),
					};
				},
			},
			{ client: true, server: false, dev: true, build: false },
		);
	},
});

function flattenMultilineDeclarations(css: string): string | null {
	if (!css.includes('\n')) {
		return null;
	}

	const len = css.length;
	let i = 0;
	let parenDepth = 0;
	let bracketDepth = 0;
	let stmtStart = -1;
	let firstColon = -1;
	let hasNewlineAfterColon = false;
	let out = '';
	let lastEmit = 0;

	function skipString(quote: number) {
		i++;
		while (i < len) {
			const ch = css.charCodeAt(i);
			if (ch === 92 /* \ */) {
				i += 2;
				continue;
			}
			if (ch === quote) {
				i++;
				return;
			}
			i++;
		}
	}

	function skipComment() {
		i += 2;
		while (i < len) {
			if (css.charCodeAt(i) === 42 /* * */ && css.charCodeAt(i + 1) === 47 /* / */) {
				i += 2;
				return;
			}
			i++;
		}
	}

	function flushDeclaration(declEnd: number, terminatorIsSemi: boolean) {
		if (stmtStart === -1 || firstColon === -1 || !hasNewlineAfterColon) {
			return;
		}
		if (css.charCodeAt(stmtStart) === 64 /* @ */) {
			return;
		}

		const valStart = firstColon + 1;
		let j = valStart;
		let collapsed = '';
		let nlCount = 0;

		while (j < declEnd) {
			const ch = css.charCodeAt(j);
			if (ch === 34 /* " */ || ch === 39 /* ' */) {
				const strStart = j++;
				while (j < declEnd) {
					const inner = css.charCodeAt(j);
					if (inner === 92 /* \ */) {
						j += 2;
						continue;
					}
					if (inner === ch) {
						j++;
						break;
					}
					j++;
				}
				collapsed += css.slice(strStart, j);
				continue;
			}

			if (ch === 47 /* / */ && css.charCodeAt(j + 1) === 42 /* * */) {
				const commentStart = j;
				j += 2;
				while (j < declEnd && !(css.charCodeAt(j) === 42 /* * */ && css.charCodeAt(j + 1) === 47 /* / */)) {
					if (css.charCodeAt(j) === 10 /* \n */) {
						nlCount++;
					}
					j++;
				}
				if (j < declEnd) {
					j += 2;
				}
				const comment = css.slice(commentStart, j);
				/* LightningCSS also drifts on multiline comments inside unparsed values. */
				collapsed += comment.includes('\n') ? ' ' : comment;
				continue;
			}

			if (ch === 13 /* \r */ || ch === 10 /* \n */) {
				if (ch === 13 && css.charCodeAt(j + 1) === 10) {
					j += 2;
				} else {
					j++;
				}
				nlCount++;
				while (j < declEnd && (css.charCodeAt(j) === 32 /* space */ || css.charCodeAt(j) === 9) /* tab */) {
					j++;
				}
				if (collapsed.length > 0 && collapsed.charCodeAt(collapsed.length - 1) !== 32) {
					collapsed += ' ';
				}
				continue;
			}

			collapsed += css.charAt(j);
			j++;
		}

		if (nlCount === 0) {
			return;
		}

		const insertPos = terminatorIsSemi ? declEnd + 1 : declEnd;
		out += css.slice(lastEmit, valStart) + collapsed + (terminatorIsSemi ? ';' : '') + '\n'.repeat(nlCount);
		lastEmit = insertPos;
	}

	while (i < len) {
		const ch = css.charCodeAt(i);
		if (ch === 34 /* " */ || ch === 39 /* ' */) {
			if (stmtStart === -1) {
				stmtStart = i;
			}
			skipString(ch);
			continue;
		}

		if (ch === 47 /* / */ && css.charCodeAt(i + 1) === 42 /* * */) {
			const commentStart = i;
			skipComment();
			if (firstColon !== -1 && css.slice(commentStart, i).includes('\n')) {
				hasNewlineAfterColon = true;
			}
			continue;
		}

		if (ch === 40 /* ( */) {
			if (stmtStart === -1) {
				stmtStart = i;
			}
			parenDepth++;
			i++;
			continue;
		}
		if (ch === 41 /* ) */) {
			if (parenDepth > 0) {
				parenDepth--;
			}
			i++;
			continue;
		}
		if (ch === 91 /* [ */) {
			if (stmtStart === -1) {
				stmtStart = i;
			}
			bracketDepth++;
			i++;
			continue;
		}
		if (ch === 93 /* ] */) {
			if (bracketDepth > 0) {
				bracketDepth--;
			}
			i++;
			continue;
		}

		if (parenDepth === 0 && bracketDepth === 0) {
			if (ch === 123 /* { */) {
				stmtStart = -1;
				firstColon = -1;
				hasNewlineAfterColon = false;
				i++;
				continue;
			}
			if (ch === 59 /* ; */) {
				flushDeclaration(i, true);
				stmtStart = -1;
				firstColon = -1;
				hasNewlineAfterColon = false;
				i++;
				continue;
			}
			if (ch === 125 /* } */) {
				flushDeclaration(i, false);
				stmtStart = -1;
				firstColon = -1;
				hasNewlineAfterColon = false;
				i++;
				continue;
			}
			if (ch === 58 /* : */ && firstColon === -1 && stmtStart !== -1) {
				firstColon = i;
				i++;
				continue;
			}
		}

		if (ch === 10 /* \n */) {
			if (firstColon !== -1) {
				hasNewlineAfterColon = true;
			}
			i++;
			continue;
		}
		if (stmtStart === -1 && ch !== 32 && ch !== 9 && ch !== 13) {
			stmtStart = i;
		}
		i++;
	}

	if (lastEmit === 0) {
		return null;
	}

	return out + css.slice(lastEmit);
}

function encodeVlq(value: number): string {
	let vlq = value < 0 ? (-value << 1) | 1 : value << 1;
	let out = '';
	do {
		let digit = vlq & 31;
		vlq >>>= 5;
		if (vlq > 0) {
			digit |= 32;
		}
		out += VLQ_CHARS.charAt(digit);
	} while (vlq > 0);
	return out;
}

function createLineIdentitySourceMap(source: string, originalCode: string) {
	const lines = originalCode.split(/\r?\n/);
	const mappingLines: string[] = [];
	let prevOrigLine = 0;
	let prevOrigCol = 0;

	for (let i = 0; i < lines.length; i++) {
		const line = lines[i] ?? '';
		const col = line.search(/\S/);
		if (col === -1) {
			mappingLines.push('');
			continue;
		}

		let seg = encodeVlq(0) + 'A' + encodeVlq(i - prevOrigLine) + encodeVlq(0 - prevOrigCol);
		prevOrigLine = i;
		prevOrigCol = 0;

		if (col > 0) {
			seg += ',' + encodeVlq(col) + 'A' + 'A' + encodeVlq(col);
			prevOrigCol = col;
		}

		mappingLines.push(seg);
	}

	return {
		version: 3 as const,
		names: [] as string[],
		sources: [source],
		sourcesContent: [originalCode],
		mappings: mappingLines.join(';'),
	};
}
