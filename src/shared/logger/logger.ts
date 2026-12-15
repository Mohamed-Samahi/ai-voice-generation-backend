import winston from 'winston';
import { inspect } from 'node:util';
import { STATUS_CODES } from 'node:http';

import { env } from '../../config/env.ts';
import { requestContext } from '../context/request-context.ts';

const { combine, timestamp, errors, json, printf } = winston.format;

const colors = {
    reset: '\x1b[0m',
    gray: '\x1b[90m',
    red: '\x1b[31m',
    green: '\x1b[32m',
    yellow: '\x1b[33m',
    blue: '\x1b[34m',
    magenta: '\x1b[35m',
    cyan: '\x1b[36m',
    white: '\x1b[37m',
    bold: '\x1b[1m',
};

const levelColors: Record<string, string> = {
    error: colors.red,
    warn: colors.yellow,
    info: colors.green,
    http: colors.cyan,
    verbose: colors.magenta,
    debug: colors.blue,
    silly: colors.gray,
};

const paint = (value: unknown, color: string): string =>
    `${color}${String(value)}${colors.reset}`;

const separator = paint('─'.repeat(80), colors.gray);

const formatValue = (value: unknown): string => {
    if (typeof value === 'string') {
        return value;
    }

    return inspect(value, {
        colors: true,
        depth: 6,
        compact: false,
        breakLength: 80,
        maxArrayLength: 50,
        maxStringLength: 2000,
    });
};

const formatMetadata = (
    metadata: Record<string, unknown>,
): string => {
    const entries = Object.entries(metadata);

    if (!entries.length) return '';

    const width = Math.max(
        ...entries.map(([key]) => key.length),
    );

    return entries
        .map(([key, value]) => {
            const label = paint(
                key.padEnd(width),
                colors.gray,
            );

            const formatted = formatValue(value)
                .replace(/\n/g, `\n${' '.repeat(width + 6)}`);

            return `  ${label} : ${formatted}`;
        })
        .join('\n');
};

const getStatusColor = (status: number): string => {
    if (status >= 500) return colors.red;
    if (status >= 400) return colors.yellow;
    if (status >= 300) return colors.cyan;

    return colors.green;
};

const correlationFormat = winston.format((info) => {
    const context = requestContext.getStore();

    if (context) {
        info.requestId ??= context.requestId;
    }

    return info;
});

const developmentFormat = printf((info) => {
    const {
        timestamp,
        level,
        message,
        stack,
        service,
        environment,
        ...metadata
    } = info;

    const header = [
        paint(timestamp, colors.gray),
        paint(
            level.toUpperCase().padEnd(7),
            levelColors[level] ?? colors.white,
        ),
    ].join('  ');

    let summary = paint(message, colors.bold);

    if (metadata.method && metadata.route) {
        const status = Number(metadata.statusCode);

        const statusLabel = metadata.aborted
            ? paint('ABORTED', colors.red)
            : paint(
                `${status} ${STATUS_CODES[status] ?? ''}`,
                getStatusColor(status),
            );

        summary = [
            paint(metadata.method, colors.blue),
            paint(metadata.route, colors.bold),
            statusLabel,
            paint(`${metadata.durationMs}ms`, colors.yellow),
        ].join('  ');
    }

    return [
        '',
        separator,
        header,
        summary,
        formatMetadata(metadata),
        stack ? paint(stack, colors.red) : '',
        separator,
    ]
        .filter(Boolean)
        .join('\n');
});

export const logger = winston.createLogger({
    level: env.LOG_LEVEL,

    defaultMeta: {
        service: 'ai-voice-generation-backend',
        environment: env.NODE_ENV,
    },

    format: combine(
        timestamp({
            format: env.NODE_ENV === 'development'
                ? 'YYYY-MM-DD HH:mm:ss.SSS'
                : undefined,
        }),
        errors({ stack: true }),
        correlationFormat(),
        env.NODE_ENV === 'development'
            ? developmentFormat
            : json(),
    ),

    transports: [
        new winston.transports.Console({
            stderrLevels: ['error', 'warn'],
        }),
    ],

    exitOnError: false,
});

logger.on('error', () => {
    process.stderr.write('Logging infrastructure failure\n');
});