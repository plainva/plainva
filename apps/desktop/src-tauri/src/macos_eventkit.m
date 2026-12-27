// macOS EventKit bridge for Plainva desktop (mirrors apps/mobile/ios/App/App/DevicePimPlugin.swift).
// Compiled only on macOS by build.rs using `clang -fobjc-arc` and linked against
// `-framework EventKit -framework Foundation`.
//
// All exported functions return heap-allocated UTF-8 JSON strings (strdup) that
// Rust MUST free via `device_pim_free_string`.

#import <EventKit/EventKit.h>
#import <Foundation/Foundation.h>
#import <AppKit/AppKit.h>
#include <stdlib.h>
#include <string.h>

static EKEventStore *sharedStore(void) {
    static EKEventStore *store = nil;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        store = [[EKEventStore alloc] init];
    });
    return store;
}

static char *dupJson(id obj) {
    NSError *err = nil;
    NSData *data = [NSJSONSerialization dataWithJSONObject:obj options:0 error:&err];
    if (!data || err) {
        NSString *fallback = [NSString stringWithFormat:@"{\"error\":\"%@\"}", err.localizedDescription ?: @"json"];
        return strdup(fallback.UTF8String);
    }
    NSString *str = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
    return strdup((str ?: @"{}").UTF8String);
}

static char *dupError(NSString *msg) {
    return dupJson(@{@"error": msg ?: @"unknown error"});
}

static NSDictionary *parseJsonDict(const char *json) {
    if (!json) return @{};
    NSData *data = [NSData dataWithBytes:json length:strlen(json)];
    id obj = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
    return [obj isKindOfClass:[NSDictionary class]] ? (NSDictionary *)obj : @{};
}

static NSString *statusName(EKAuthorizationStatus s) {
    if (s == EKAuthorizationStatusNotDetermined) return @"notDetermined";
    if (s == EKAuthorizationStatusDenied) return @"denied";
    if (s == EKAuthorizationStatusRestricted) return @"restricted";
    if (@available(macOS 14.0, *)) {
        if (s == EKAuthorizationStatusFullAccess) return @"fullAccess";
        if (s == EKAuthorizationStatusWriteOnly) return @"writeOnly";
    }
    if (s == 3) return @"fullAccess"; // EKAuthorizationStatusAuthorized pre-macOS 14
    return @"denied";
}

static NSString *hexColor(CGColorRef cg) {
    if (!cg) return nil;
    NSColor *c = [NSColor colorWithCGColor:cg];
    if (!c) return nil;
    NSColor *rgb = [c colorUsingColorSpace:[NSColorSpace sRGBColorSpace]];
    if (!rgb) return nil;
    int r = (int)lround(rgb.redComponent * 255.0);
    int g = (int)lround(rgb.greenComponent * 255.0);
    int b = (int)lround(rgb.blueComponent * 255.0);
    return [NSString stringWithFormat:@"#%02x%02x%02x", r, g, b];
}

static NSString *versionOf(EKCalendarItem *item) {
    NSDate *mod = item.lastModifiedDate;
    long long ms = mod ? (long long)llround(mod.timeIntervalSince1970 * 1000.0) : 0;
    return [NSString stringWithFormat:@"m%lld", ms];
}

static NSString *rruleStringOf(EKRecurrenceRule *rule) {
    if (!rule) return nil;
    NSString *freq = @"DAILY";
    switch (rule.frequency) {
        case EKRecurrenceFrequencyDaily: freq = @"DAILY"; break;
        case EKRecurrenceFrequencyWeekly: freq = @"WEEKLY"; break;
        case EKRecurrenceFrequencyMonthly: freq = @"MONTHLY"; break;
        case EKRecurrenceFrequencyYearly: freq = @"YEARLY"; break;
    }
    NSMutableArray<NSString *> *parts = [NSMutableArray arrayWithObject:[NSString stringWithFormat:@"FREQ=%@", freq]];
    if (rule.interval > 1) {
        [parts addObject:[NSString stringWithFormat:@"INTERVAL=%ld", (long)rule.interval]];
    }
    if (rule.daysOfTheWeek.count > 0) {
        NSArray<NSString *> *names = @[@"", @"SU", @"MO", @"TU", @"WE", @"TH", @"FR", @"SA"];
        NSMutableArray<NSString *> *dows = [NSMutableArray array];
        for (EKRecurrenceDayOfWeek *d in rule.daysOfTheWeek) {
            NSInteger idx = d.dayOfTheWeek;
            if (idx >= 1 && idx <= 7) {
                if (d.weekNumber != 0) [dows addObject:[NSString stringWithFormat:@"%ld%@", (long)d.weekNumber, names[idx]]];
                else [dows addObject:names[idx]];
            }
        }
        if (dows.count > 0) [parts addObject:[NSString stringWithFormat:@"BYDAY=%@", [dows componentsJoinedByString:@","]]];
    }
    if (rule.daysOfTheMonth.count > 0) {
        NSMutableArray<NSString *> *doms = [NSMutableArray array];
        for (NSNumber *n in rule.daysOfTheMonth) [doms addObject:n.stringValue];
        [parts addObject:[NSString stringWithFormat:@"BYMONTHDAY=%@", [doms componentsJoinedByString:@","]]];
    }
    if (rule.monthsOfTheYear.count > 0) {
        NSMutableArray<NSString *> *mos = [NSMutableArray array];
        for (NSNumber *n in rule.monthsOfTheYear) [mos addObject:n.stringValue];
        [parts addObject:[NSString stringWithFormat:@"BYMONTH=%@", [mos componentsJoinedByString:@","]]];
    }
    if (rule.recurrenceEnd) {
        if (rule.recurrenceEnd.occurrenceCount > 0) {
            [parts addObject:[NSString stringWithFormat:@"COUNT=%lu", (unsigned long)rule.recurrenceEnd.occurrenceCount]];
        } else if (rule.recurrenceEnd.endDate) {
            NSDateFormatter *df = [[NSDateFormatter alloc] init];
            df.timeZone = [NSTimeZone timeZoneWithAbbreviation:@"UTC"];
            df.dateFormat = @"yyyyMMdd'T'HHmmss'Z'";
            [parts addObject:[NSString stringWithFormat:@"UNTIL=%@", [df stringFromDate:rule.recurrenceEnd.endDate]]];
        }
    }
    return [parts componentsJoinedByString:@";"];
}

static NSDictionary *eventToDict(EKEvent *ev) {
    long long startTs = (long long)llround(ev.startDate.timeIntervalSince1970 * 1000.0);
    long long endTs = (long long)llround(ev.endDate.timeIntervalSince1970 * 1000.0);
    NSMutableDictionary *d = [@{
        @"id": ev.eventIdentifier ?: @"",
        @"title": ev.title ?: @"",
        @"startTs": @(startTs),
        @"endTs": @(endTs),
        @"allDay": @(ev.isAllDay),
        @"version": versionOf(ev),
    } mutableCopy];
    if (ev.hasRecurrenceRules && ev.eventIdentifier) {
        d[@"seriesId"] = ev.eventIdentifier;
        NSString *r = rruleStringOf(ev.recurrenceRules.firstObject);
        if (r) d[@"rrule"] = r;
    }
    if (ev.location.length > 0) d[@"location"] = ev.location;
    if (ev.notes.length > 0) d[@"notes"] = ev.notes;
    if (ev.URL.absoluteString.length > 0) d[@"url"] = ev.URL.absoluteString;
    switch (ev.status) {
        case EKEventStatusConfirmed: d[@"status"] = @"confirmed"; break;
        case EKEventStatusTentative: d[@"status"] = @"tentative"; break;
        case EKEventStatusCanceled: d[@"status"] = @"cancelled"; break;
        default: break;
    }
    return d;
}

static NSString *reminderDueOf(EKReminder *rem) {
    NSDateComponents *dc = rem.dueDateComponents;
    if (!dc || dc.year == NSDateComponentUndefined || dc.month == NSDateComponentUndefined || dc.day == NSDateComponentUndefined) {
        return nil;
    }
    if (dc.hour != NSDateComponentUndefined && dc.minute != NSDateComponentUndefined) {
        return [NSString stringWithFormat:@"%04ld-%02ld-%02ldT%02ld:%02ld",
                (long)dc.year, (long)dc.month, (long)dc.day, (long)dc.hour, (long)dc.minute];
    }
    return [NSString stringWithFormat:@"%04ld-%02ld-%02ld",
            (long)dc.year, (long)dc.month, (long)dc.day];
}

static NSDateComponents *parseReminderDue(NSString *due) {
    if (!due || due.length < 10) return nil;
    NSArray<NSString *> *parts = [due componentsSeparatedByString:@"T"];
    NSArray<NSString *> *ymd = [parts[0] componentsSeparatedByString:@"-"];
    if (ymd.count != 3) return nil;
    NSDateComponents *dc = [[NSDateComponents alloc] init];
    dc.calendar = [NSCalendar currentCalendar];
    dc.year = ymd[0].integerValue;
    dc.month = ymd[1].integerValue;
    dc.day = ymd[2].integerValue;
    if (parts.count >= 2 && parts[1].length >= 5) {
        NSArray<NSString *> *hm = [parts[1] componentsSeparatedByString:@":"];
        if (hm.count >= 2) {
            dc.hour = hm[0].integerValue;
            dc.minute = hm[1].integerValue;
        }
    }
    return dc;
}

static NSDictionary *reminderToDict(EKReminder *rem) {
    NSMutableDictionary *d = [@{
        @"id": rem.calendarItemIdentifier ?: @"",
        @"listId": rem.calendar.calendarIdentifier ?: @"",
        @"title": rem.title ?: @"",
        @"completed": @(rem.isCompleted),
        @"version": versionOf(rem),
    } mutableCopy];
    if (rem.notes.length > 0) d[@"notes"] = rem.notes;
    NSString *due = reminderDueOf(rem);
    if (due) d[@"due"] = due;
    if (rem.hasRecurrenceRules) d[@"recurring"] = @YES;
    return d;
}

static EKEvent *findEvent(EKEventStore *store, NSString *eventId, NSNumber *occurrenceStartTs) {
    if (!eventId) return nil;
    if (occurrenceStartTs && [occurrenceStartTs isKindOfClass:[NSNumber class]]) {
        double sec = occurrenceStartTs.doubleValue / 1000.0;
        NSDate *from = [NSDate dateWithTimeIntervalSince1970:sec - 86400.0];
        NSDate *to = [NSDate dateWithTimeIntervalSince1970:sec + 86400.0];
        NSPredicate *pred = [store predicateForEventsWithStartDate:from endDate:to calendars:nil];
        NSArray<EKEvent *> *matches = [store eventsMatchingPredicate:pred];
        EKEvent *best = nil;
        double bestDiff = 1e18;
        for (EKEvent *ev in matches) {
            if (![ev.eventIdentifier isEqualToString:eventId]) continue;
            double diff = fabs(ev.startDate.timeIntervalSince1970 - sec);
            if (diff < bestDiff) {
                bestDiff = diff;
                best = ev;
            }
        }
        if (best) return best;
    }
    return [store eventWithIdentifier:eventId];
}

// MARK: - Exported C ABI

void device_pim_free_string(char *ptr) {
    if (ptr) free(ptr);
}

char *device_pim_authorization_status(void) {
    return dupJson(@{
        @"events": statusName([EKEventStore authorizationStatusForEntityType:EKEntityTypeEvent]),
        @"reminders": statusName([EKEventStore authorizationStatusForEntityType:EKEntityTypeReminder]),
    });
}

char *device_pim_request_access(int wantEvents, int wantReminders) {
    EKEventStore *store = sharedStore();
    dispatch_group_t group = dispatch_group_create();
    if (wantEvents) {
        dispatch_group_enter(group);
        if (@available(macOS 14.0, *)) {
            [store requestFullAccessToEventsWithCompletion:^(BOOL granted, NSError *err) {
                (void)granted; (void)err;
                dispatch_group_leave(group);
            }];
        } else {
            [store requestAccessToEntityType:EKEntityTypeEvent completion:^(BOOL granted, NSError *err) {
                (void)granted; (void)err;
                dispatch_group_leave(group);
            }];
        }
    }
    if (wantReminders) {
        dispatch_group_enter(group);
        if (@available(macOS 14.0, *)) {
            [store requestFullAccessToRemindersWithCompletion:^(BOOL granted, NSError *err) {
                (void)granted; (void)err;
                dispatch_group_leave(group);
            }];
        } else {
            [store requestAccessToEntityType:EKEntityTypeReminder completion:^(BOOL granted, NSError *err) {
                (void)granted; (void)err;
                dispatch_group_leave(group);
            }];
        }
    }
    dispatch_group_wait(group, dispatch_time(DISPATCH_TIME_NOW, (int64_t)(60 * NSEC_PER_SEC)));
    return device_pim_authorization_status();
}

char *device_pim_open_settings(void) {
    dispatch_async(dispatch_get_main_queue(), ^{
        NSURL *url = [NSURL URLWithString:@"x-apple.systempreferences:com.apple.preference.security?Privacy_Calendars"];
        if (url) [[NSWorkspace sharedWorkspace] openURL:url];
    });
    return dupJson(@{@"ok": @YES});
}

char *device_pim_list_collections(void) {
    EKEventStore *store = sharedStore();
    NSMutableArray *out = [NSMutableArray array];
    for (EKCalendar *cal in [store calendarsForEntityType:EKEntityTypeEvent]) {
        NSMutableDictionary *d = [@{
            @"id": cal.calendarIdentifier ?: @"",
            @"title": cal.title ?: @"",
            @"writable": @(cal.allowsContentModifications),
            @"kind": @"event",
        } mutableCopy];
        NSString *color = hexColor(cal.CGColor);
        if (color) d[@"color"] = color;
        if (cal.source.title.length > 0) d[@"source"] = cal.source.title;
        [out addObject:d];
    }
    for (EKCalendar *cal in [store calendarsForEntityType:EKEntityTypeReminder]) {
        NSMutableDictionary *d = [@{
            @"id": cal.calendarIdentifier ?: @"",
            @"title": cal.title ?: @"",
            @"writable": @(cal.allowsContentModifications),
            @"kind": @"reminder",
        } mutableCopy];
        NSString *color = hexColor(cal.CGColor);
        if (color) d[@"color"] = color;
        if (cal.source.title.length > 0) d[@"source"] = cal.source.title;
        [out addObject:d];
    }
    return dupJson(@{@"collections": out});
}

char *device_pim_events(const char *calendarId, double fromTs, double toTs) {
    EKEventStore *store = sharedStore();
    NSString *cid = calendarId ? [NSString stringWithUTF8String:calendarId] : nil;
    EKCalendar *cal = cid ? [store calendarWithIdentifier:cid] : nil;
    if (!cal) return dupJson(@{@"events": @[]});
    NSDate *from = [NSDate dateWithTimeIntervalSince1970:fromTs / 1000.0];
    NSDate *to = [NSDate dateWithTimeIntervalSince1970:toTs / 1000.0];
    NSPredicate *pred = [store predicateForEventsWithStartDate:from endDate:to calendars:@[cal]];
    NSArray<EKEvent *> *events = [store eventsMatchingPredicate:pred];
    NSMutableArray *out = [NSMutableArray arrayWithCapacity:events.count];
    for (EKEvent *ev in events) [out addObject:eventToDict(ev)];
    return dupJson(@{@"events": out});
}

char *device_pim_event(const char *eventId, int hasOccStart, double occStartTs) {
    EKEventStore *store = sharedStore();
    NSString *eid = eventId ? [NSString stringWithUTF8String:eventId] : nil;
    EKEvent *ev = findEvent(store, eid, hasOccStart ? @(occStartTs) : nil);
    if (!ev) return dupJson(@{@"event": [NSNull null]});
    return dupJson(@{@"event": eventToDict(ev)});
}

char *device_pim_create_event(const char *calendarId, const char *draftJson) {
    EKEventStore *store = sharedStore();
    NSString *cid = calendarId ? [NSString stringWithUTF8String:calendarId] : nil;
    EKCalendar *cal = cid ? [store calendarWithIdentifier:cid] : nil;
    if (!cal) return dupError(@"calendar not found");
    NSDictionary *draft = parseJsonDict(draftJson);
    EKEvent *ev = [EKEvent eventWithEventStore:store];
    ev.calendar = cal;
    ev.title = [draft[@"title"] isKindOfClass:[NSString class]] ? draft[@"title"] : @"";
    if ([draft[@"startTs"] isKindOfClass:[NSNumber class]]) {
        ev.startDate = [NSDate dateWithTimeIntervalSince1970:[draft[@"startTs"] doubleValue] / 1000.0];
    }
    if ([draft[@"endTs"] isKindOfClass:[NSNumber class]]) {
        ev.endDate = [NSDate dateWithTimeIntervalSince1970:[draft[@"endTs"] doubleValue] / 1000.0];
    }
    ev.allDay = [draft[@"allDay"] boolValue];
    if ([draft[@"location"] isKindOfClass:[NSString class]]) ev.location = draft[@"location"];
    if ([draft[@"notes"] isKindOfClass:[NSString class]]) ev.notes = draft[@"notes"];
    NSError *err = nil;
    if (![store saveEvent:ev span:EKSpanThisEvent commit:YES error:&err]) {
        return dupError(err.localizedDescription ?: @"saveEvent failed");
    }
    return dupJson(@{@"event": eventToDict(ev)});
}

char *device_pim_update_event(const char *eventId, int hasOccStart, double occStartTs, const char *draftJson) {
    EKEventStore *store = sharedStore();
    NSString *eid = eventId ? [NSString stringWithUTF8String:eventId] : nil;
    EKEvent *ev = findEvent(store, eid, hasOccStart ? @(occStartTs) : nil);
    if (!ev) return dupError(@"event not found");
    NSDictionary *draft = parseJsonDict(draftJson);
    if ([draft[@"title"] isKindOfClass:[NSString class]]) ev.title = draft[@"title"];
    if ([draft[@"startTs"] isKindOfClass:[NSNumber class]]) {
        ev.startDate = [NSDate dateWithTimeIntervalSince1970:[draft[@"startTs"] doubleValue] / 1000.0];
    }
    if ([draft[@"endTs"] isKindOfClass:[NSNumber class]]) {
        ev.endDate = [NSDate dateWithTimeIntervalSince1970:[draft[@"endTs"] doubleValue] / 1000.0];
    }
    if (draft[@"allDay"]) ev.allDay = [draft[@"allDay"] boolValue];
    if ([draft[@"location"] isKindOfClass:[NSString class]]) ev.location = draft[@"location"];
    if ([draft[@"notes"] isKindOfClass:[NSString class]]) ev.notes = draft[@"notes"];
    EKSpan span = (hasOccStart || !ev.hasRecurrenceRules) ? EKSpanThisEvent : EKSpanFutureEvents;
    NSError *err = nil;
    if (![store saveEvent:ev span:span commit:YES error:&err]) {
        return dupError(err.localizedDescription ?: @"saveEvent failed");
    }
    return dupJson(@{@"event": eventToDict(ev)});
}

char *device_pim_delete_event(const char *eventId, int hasOccStart, double occStartTs) {
    EKEventStore *store = sharedStore();
    NSString *eid = eventId ? [NSString stringWithUTF8String:eventId] : nil;
    EKEvent *ev = findEvent(store, eid, hasOccStart ? @(occStartTs) : nil);
    if (!ev) return dupJson(@{@"ok": @YES});
    EKSpan span = (hasOccStart || !ev.hasRecurrenceRules) ? EKSpanThisEvent : EKSpanFutureEvents;
    NSError *err = nil;
    if (![store removeEvent:ev span:span commit:YES error:&err]) {
        return dupError(err.localizedDescription ?: @"removeEvent failed");
    }
    return dupJson(@{@"ok": @YES});
}

char *device_pim_reminders(const char *listId) {
    EKEventStore *store = sharedStore();
    NSString *lid = listId ? [NSString stringWithUTF8String:listId] : nil;
    EKCalendar *cal = lid ? [store calendarWithIdentifier:lid] : nil;
    if (!cal) return dupJson(@{@"reminders": @[]});
    NSPredicate *pred = [store predicateForRemindersInCalendars:@[cal]];
    __block NSArray<EKReminder *> *found = @[];
    dispatch_semaphore_t sem = dispatch_semaphore_create(0);
    [store fetchRemindersMatchingPredicate:pred completion:^(NSArray<EKReminder *> *reminders) {
        found = reminders ?: @[];
        dispatch_semaphore_signal(sem);
    }];
    dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, (int64_t)(30 * NSEC_PER_SEC)));
    NSMutableArray *out = [NSMutableArray arrayWithCapacity:found.count];
    for (EKReminder *rem in found) [out addObject:reminderToDict(rem)];
    return dupJson(@{@"reminders": out});
}

char *device_pim_reminder(const char *reminderId) {
    EKEventStore *store = sharedStore();
    NSString *rid = reminderId ? [NSString stringWithUTF8String:reminderId] : nil;
    EKCalendarItem *item = rid ? [store calendarItemWithIdentifier:rid] : nil;
    if (![item isKindOfClass:[EKReminder class]]) return dupJson(@{@"reminder": [NSNull null]});
    return dupJson(@{@"reminder": reminderToDict((EKReminder *)item)});
}

char *device_pim_create_reminder(const char *listId, const char *draftJson) {
    EKEventStore *store = sharedStore();
    NSString *lid = listId ? [NSString stringWithUTF8String:listId] : nil;
    EKCalendar *cal = lid ? [store calendarWithIdentifier:lid] : nil;
    if (!cal) return dupError(@"reminder list not found");
    NSDictionary *draft = parseJsonDict(draftJson);
    EKReminder *rem = [EKReminder reminderWithEventStore:store];
    rem.calendar = cal;
    rem.title = [draft[@"title"] isKindOfClass:[NSString class]] ? draft[@"title"] : @"";
    if ([draft[@"notes"] isKindOfClass:[NSString class]]) rem.notes = draft[@"notes"];
    if ([draft[@"due"] isKindOfClass:[NSString class]]) rem.dueDateComponents = parseReminderDue(draft[@"due"]);
    rem.completed = [draft[@"completed"] boolValue];
    NSError *err = nil;
    if (![store saveReminder:rem commit:YES error:&err]) {
        return dupError(err.localizedDescription ?: @"saveReminder failed");
    }
    return dupJson(@{@"reminder": reminderToDict(rem)});
}

char *device_pim_update_reminder(const char *reminderId, const char *draftJson) {
    EKEventStore *store = sharedStore();
    NSString *rid = reminderId ? [NSString stringWithUTF8String:reminderId] : nil;
    EKCalendarItem *item = rid ? [store calendarItemWithIdentifier:rid] : nil;
    if (![item isKindOfClass:[EKReminder class]]) return dupError(@"reminder not found");
    EKReminder *rem = (EKReminder *)item;
    NSDictionary *draft = parseJsonDict(draftJson);
    if ([draft[@"title"] isKindOfClass:[NSString class]]) rem.title = draft[@"title"];
    if ([draft[@"notes"] isKindOfClass:[NSString class]]) rem.notes = draft[@"notes"];
    if ([draft[@"due"] isKindOfClass:[NSString class]]) rem.dueDateComponents = parseReminderDue(draft[@"due"]);
    else rem.dueDateComponents = nil;
    if (draft[@"completed"]) rem.completed = [draft[@"completed"] boolValue];
    NSError *err = nil;
    if (![store saveReminder:rem commit:YES error:&err]) {
        return dupError(err.localizedDescription ?: @"saveReminder failed");
    }
    return dupJson(@{@"reminder": reminderToDict(rem)});
}

char *device_pim_delete_reminder(const char *reminderId) {
    EKEventStore *store = sharedStore();
    NSString *rid = reminderId ? [NSString stringWithUTF8String:reminderId] : nil;
    EKCalendarItem *item = rid ? [store calendarItemWithIdentifier:rid] : nil;
    if (![item isKindOfClass:[EKReminder class]]) return dupJson(@{@"ok": @YES});
    NSError *err = nil;
    if (![store removeReminder:(EKReminder *)item commit:YES error:&err]) {
        return dupError(err.localizedDescription ?: @"removeReminder failed");
    }
    return dupJson(@{@"ok": @YES});
}
