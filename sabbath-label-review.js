'use strict';
/**
 * Read-only review of Sunday-labelled service types and records.
 *
 * Sabbath services are held on Saturdays and are labelled "Sabbath ...". This tool reads a church
 * JSON file (a backup exported from the app) and PREPARES a proposed correction for a person to
 * review. It changes nothing: no file, no database record, no service id and no date is written.
 *
 *   node sabbath-label-review.js <church-backup.json> [--markdown]
 *
 * The output names real people's records only by service id, date, type and attendance count.
 * Keep the output in the church Google Drive folder. Do not commit it to this repository.
 */
const fs = require('fs');

const SUNDAY = /\bsunday\b/i;
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function weekdayOf(iso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!match) return '';
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return Number.isNaN(date.getTime()) ? '' : WEEKDAYS[date.getUTCDay()];
}

function previousDay(iso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!match) return '';
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) - 1));
  return date.toISOString().slice(0, 10);
}

// "Sunday Morning" becomes "Sabbath Morning". Only the word Sunday changes.
function proposedTypeName(name) {
  return String(name || '').replace(/\bsunday\b/gi, 'Sabbath');
}

function dateNote(service) {
  const weekday = weekdayOf(service.date);
  if (!weekday) return { weekday: '', note: 'The date is missing or not in YYYY-MM-DD form. Review by hand.', proposedDate: '' };
  if (weekday === 'Saturday') return { weekday, note: 'Saturday. No date change needed.', proposedDate: '' };
  if (weekday === 'Sunday') {
    return {
      weekday,
      note: 'Sunday date. Confirm with the church whether this service was held on the Saturday before. The date was not changed.',
      proposedDate: previousDay(service.date)
    };
  }
  return { weekday, note: weekday + ' date. Review by hand. The date was not changed.', proposedDate: '' };
}

function review(state) {
  const source = state || {};
  const types = Array.isArray(source.serviceTypes) ? source.serviceTypes.map(String) : [];
  const services = Array.isArray(source.services) ? source.services : [];
  const typeSet = new Set(types);

  const sundayTypes = types.filter((name) => SUNDAY.test(name));
  const typeRenames = sundayTypes.map((from) => {
    const to = proposedTypeName(from);
    return {
      from,
      to,
      serviceCount: services.filter((service) => service && service.type === from).length,
      targetAlreadyExists: typeSet.has(to)
    };
  });

  const labelledServices = services
    .filter((service) => service && SUNDAY.test(String(service.type || '')))
    .map((service) => {
      const date = dateNote(service);
      return {
        id: service.id,
        date: service.date || '',
        weekday: date.weekday,
        startTime: service.startTime || '',
        type: service.type,
        proposedType: proposedTypeName(service.type),
        attendanceCount: Array.isArray(service.attendedBy) ? service.attendedBy.length : 0,
        dateNote: date.note,
        proposedDate: date.proposedDate
      };
    });

  // Types that are not labelled Sunday but whose records sit on a Sunday are listed for information only.
  const otherOnSunday = services
    .filter((service) => service && !SUNDAY.test(String(service.type || '')) && weekdayOf(service.date) === 'Sunday')
    .map((service) => ({ id: service.id, date: service.date, type: service.type || '' }));

  return {
    readOnly: true,
    summary: {
      sundayTypes: sundayTypes.length,
      sundayLabelledServices: labelledServices.length,
      onSundayDates: labelledServices.filter((service) => service.weekday === 'Sunday').length,
      otherServicesOnSundayDates: otherOnSunday.length
    },
    typeRenames,
    services: labelledServices,
    otherServicesOnSundayDates: otherOnSunday,
    steps: [
      'Review each proposed type name and each flagged date with the church.',
      'Take and store a complete backup first.',
      'Apply approved renames through the app one type at a time. Service ids and attendance links stay as they are.',
      'Where a type name already exists, merge by moving records to the existing type only after approval.',
      'Change a service date only after the church confirms it. Nothing here changes a date.'
    ]
  };
}

function toMarkdown(result) {
  const lines = ['# Proposed Sabbath terminology correction (for review only)', ''];
  lines.push('Nothing has been changed. Service ids, dates and attendance links are exactly as they were.', '');
  lines.push('Sunday-labelled types: ' + result.summary.sundayTypes);
  lines.push('Sunday-labelled services: ' + result.summary.sundayLabelledServices + ' (on a Sunday date: ' + result.summary.onSundayDates + ')');
  lines.push('Other services dated on a Sunday: ' + result.summary.otherServicesOnSundayDates, '');
  lines.push('## Type names', '');
  if (!result.typeRenames.length) lines.push('No Sunday-labelled service types.');
  result.typeRenames.forEach((item) => {
    lines.push('- "' + item.from + '" -> "' + item.to + '" (' + item.serviceCount + ' service(s))' + (item.targetAlreadyExists ? ' - the new name already exists, so approve a merge first' : ''));
  });
  lines.push('', '## Services', '');
  if (!result.services.length) lines.push('No Sunday-labelled services.');
  result.services.forEach((item) => {
    lines.push('- ' + item.id + ' | ' + item.date + ' ' + item.weekday + ' ' + item.startTime + ' | ' + item.type + ' -> ' + item.proposedType + ' | attendance ' + item.attendanceCount + ' | ' + item.dateNote + (item.proposedDate ? ' Proposed date if confirmed: ' + item.proposedDate + '.' : ''));
  });
  if (result.otherServicesOnSundayDates.length) {
    lines.push('', '## Other services dated on a Sunday (information only)', '');
    result.otherServicesOnSundayDates.forEach((item) => lines.push('- ' + item.id + ' | ' + item.date + ' | ' + item.type));
  }
  lines.push('', '## Steps', '');
  result.steps.forEach((step, index) => lines.push((index + 1) + '. ' + step));
  return lines.join('\n') + '\n';
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const file = args.find((arg) => !arg.startsWith('--'));
  if (!file) {
    console.error('Usage: node sabbath-label-review.js <church-backup.json> [--markdown]');
    process.exit(2);
  }
  const result = review(JSON.parse(fs.readFileSync(file, 'utf8')));
  process.stdout.write(args.includes('--markdown') ? toMarkdown(result) : JSON.stringify(result, null, 2) + '\n');
}

module.exports = { review, toMarkdown, proposedTypeName, weekdayOf, previousDay };
