import Foundation
import Capacitor
import HealthKit
import BackgroundTasks
import Security
import UIKit

/// Reads workouts and daily step totals from Apple Health for the Race Yah web app.
/// The page posts what this returns to the ingestWorkouts function, the same as the Android app does.
@objc(RaceYahHealthPlugin)
public class RaceYahHealthPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "RaceYahHealthPlugin"
    public let jsName = "RaceYahHealth"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "available", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "authorize", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "read", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "background", returnType: CAPPluginReturnPromise),
    ]

    private let reader = HealthReader()

    @objc func available(_ call: CAPPluginCall) {
        call.resolve(["available": HKHealthStore.isHealthDataAvailable()])
    }

    @objc func authorize(_ call: CAPPluginCall) {
        guard HKHealthStore.isHealthDataAvailable() else {
            call.reject("Apple Health is not available on this device")
            return
        }
        reader.store.requestAuthorization(toShare: nil, read: reader.readTypes) { ok, error in
            if let error = error { call.reject(error.localizedDescription); return }
            call.resolve(["ok": ok])
        }
    }

    /// token: this phone's sync token, or empty to stop syncing (signed out).
    @objc func background(_ call: CAPPluginCall) {
        let token = call.getString("token") ?? ""
        DispatchQueue.main.async {
            if token.isEmpty { HealthSync.shared.stop() } else { HealthSync.shared.use(token: token) }
            call.resolve()
        }
    }

    /// since: milliseconds since 1970. Returns { workouts: [...], days: [...] }.
    @objc func read(_ call: CAPPluginCall) {
        guard HKHealthStore.isHealthDataAvailable() else {
            call.reject("Apple Health is not available on this device")
            return
        }
        let now = Date()
        let sinceMs = call.getDouble("since") ?? (now.timeIntervalSince1970 - 30 * 86400) * 1000
        let since = Date(timeIntervalSince1970: sinceMs / 1000)

        reader.read(since: since, until: now) { data in
            guard let data = data else { call.reject("Apple Health could not be read"); return }
            call.resolve(["workouts": data.workouts, "days": data.days])
        }
    }
}

/// Reads Apple Health. Gives nil when it can't be read, for example while the iPhone is locked.
final class HealthReader {
    let store = HKHealthStore()

    var readTypes: Set<HKObjectType> {
        var s: Set<HKObjectType> = [HKObjectType.workoutType()]
        let ids: [HKQuantityTypeIdentifier] = [.stepCount, .distanceWalkingRunning, .distanceCycling, .distanceSwimming, .flightsClimbed]
        for id in ids { if let t = HKObjectType.quantityType(forIdentifier: id) { s.insert(t) } }
        return s
    }

    /// Health data is encrypted while the iPhone is locked. Other errors, such as no data yet, just mean nothing to send.
    private func locked(_ error: Error?) -> Bool { (error as? HKError)?.code == .errorDatabaseInaccessible }

    func read(since: Date, until: Date, done: @escaping ((workouts: [[String: Any]], days: [[String: Any]])?) -> Void) {
        readWorkouts(since: since, until: until) { workouts in
            guard let workouts = workouts else { done(nil); return }
            self.readDays(since: since, until: until) { days in
                guard let days = days else { done(nil); return }
                done((workouts, days))
            }
        }
    }

    // MARK: - Workouts

    private func sportOf(_ t: HKWorkoutActivityType) -> String? {
        switch t {
        case .running: return "run"
        case .walking, .hiking, .stairClimbing, .stairs: return "walk"
        case .cycling, .handCycling: return "cycle"
        case .swimming: return "swim"
        case .rowing, .paddleSports: return "row"
        default: return nil
        }
    }

    /// Names the app or device a workout came from, using Race Yah's list of sources.
    private func sourceOf(_ w: HKWorkout) -> String {
        let bundle = w.sourceRevision.source.bundleIdentifier.lowercased()
        let name = w.sourceRevision.source.name.lowercased()
        let both = bundle + " " + name
        if both.contains("garmin") { return "Garmin" }
        if both.contains("strava") { return "Strava" }
        if both.contains("polar") { return "Polar" }
        if both.contains("suunto") { return "Suunto" }
        if both.contains("coros") { return "Coros" }
        if both.contains("wahoo") { return "Wahoo" }
        if both.contains("fitbit") { return "Fitbit" }
        if both.contains("zepp") || both.contains("huami") { return "Zepp" }
        if bundle.hasPrefix("com.apple") {
            let product = (w.sourceRevision.productType ?? "").lowercased()
            if product.contains("watch") || bundle.contains("watch") { return "Apple Watch" }
        }
        return "Apple Health"
    }

    private func metres(_ q: HKQuantity?) -> Double {
        guard let q = q, q.is(compatibleWith: .meter()) else { return 0 }
        return q.doubleValue(for: .meter())
    }

    private func readWorkouts(since: Date, until: Date, done: @escaping ([[String: Any]]?) -> Void) {
        let pred = HKQuery.predicateForSamples(withStart: since, end: until, options: [])
        let sort = NSSortDescriptor(key: HKSampleSortIdentifierStartDate, ascending: true)
        let q = HKSampleQuery(sampleType: .workoutType(), predicate: pred, limit: 300, sortDescriptors: [sort]) { _, samples, error in
            if self.locked(error) { done(nil); return }
            let list = (samples as? [HKWorkout]) ?? []
            var out: [[String: Any]] = []
            let lock = NSLock()
            let group = DispatchGroup()
            for w in list {
                guard let sport = self.sportOf(w.workoutActivityType) else { continue }
                let up = self.metres(w.metadata?[HKMetadataKeyElevationAscended] as? HKQuantity)
                let dn = self.metres(w.metadata?[HKMetadataKeyElevationDescended] as? HKQuantity)
                var row: [String: Any] = [
                    "id": w.uuid.uuidString,
                    "sport": sport,
                    "km": (w.totalDistance?.doubleValue(for: .meter()) ?? 0) / 1000,
                    "up": up,
                    "dn": dn > 0 ? dn : up, // most routes finish where they start
                    "min": Int(w.duration / 60),
                    "startAt": w.startDate.timeIntervalSince1970 * 1000,
                    "source": self.sourceOf(w),
                    "steps": 0,
                ]
                group.enter()
                self.sum(.stepCount, unit: .count(), from: w.startDate, to: w.endDate) { steps in
                    row["steps"] = Int(steps)
                    lock.lock(); out.append(row); lock.unlock()
                    group.leave()
                }
            }
            group.notify(queue: .global()) {
                done(out.sorted { ($0["startAt"] as? Double ?? 0) < ($1["startAt"] as? Double ?? 0) })
            }
        }
        store.execute(q)
    }

    private func sum(_ id: HKQuantityTypeIdentifier, unit: HKUnit, from: Date, to: Date, done: @escaping (Double) -> Void) {
        guard let type = HKQuantityType.quantityType(forIdentifier: id) else { done(0); return }
        let pred = HKQuery.predicateForSamples(withStart: from, end: to, options: .strictStartDate)
        let q = HKStatisticsQuery(quantityType: type, quantitySamplePredicate: pred, options: .cumulativeSum) { _, stats, _ in
            done(stats?.sumQuantity()?.doubleValue(for: unit) ?? 0)
        }
        store.execute(q)
    }

    // MARK: - Daily steps (Apple Health merges iPhone and Watch so steps are not counted twice)

    private func readDays(since: Date, until: Date, done: @escaping ([[String: Any]]?) -> Void) {
        guard let type = HKQuantityType.quantityType(forIdentifier: .stepCount) else { done([]); return }
        let cal = Calendar.current
        let first = cal.startOfDay(for: since)
        let q = HKStatisticsCollectionQuery(
            quantityType: type,
            quantitySamplePredicate: HKQuery.predicateForSamples(withStart: first, end: until, options: []),
            options: .cumulativeSum,
            anchorDate: first,
            intervalComponents: DateComponents(day: 1)
        )
        q.initialResultsHandler = { _, results, error in
            if self.locked(error) { done(nil); return }
            var out: [[String: Any]] = []
            let fmt = DateFormatter()
            fmt.calendar = Calendar(identifier: .gregorian)
            fmt.locale = Locale(identifier: "en_US_POSIX")
            fmt.timeZone = cal.timeZone
            fmt.dateFormat = "yyyy-MM-dd"
            results?.enumerateStatistics(from: first, to: until) { stats, _ in
                let steps = stats.sumQuantity()?.doubleValue(for: .count()) ?? 0
                if steps <= 0 { return }
                out.append([
                    "day": fmt.string(from: stats.startDate),
                    "steps": Int(steps),
                    "startAt": stats.startDate.timeIntervalSince1970 * 1000,
                ])
            }
            done(out)
        }
        store.execute(q)
    }
}

/// Syncs while the app is closed. Apple Health wakes the app when a workout is saved and up to hourly
/// for steps; a background refresh every few hours is the safety net. iOS decides the exact times.
/// Everything here runs on the main queue, except the reading and the upload themselves.
final class HealthSync {
    static let shared = HealthSync()
    private static let taskId = "app.raceyah.sync"
    private static let url = URL(string: "https://africa-south1-raceyah.cloudfunctions.net/ingestWorkouts")!
    private static let lastKey = "raceyah.bg.last"

    private let reader = HealthReader()
    private var observers: [HKObserverQuery] = []
    private var running = false
    private var again = false
    private var waiting: [(Bool) -> Void] = []

    /// Call while the app launches, also when iOS launches it in the background.
    func launch() {
        BGTaskScheduler.shared.register(forTaskWithIdentifier: Self.taskId, using: .main) { task in
            self.scheduleRefresh()
            var finished = false
            let finish: (Bool) -> Void = { ok in
                if finished { return }
                finished = true
                task.setTaskCompleted(success: ok)
            }
            task.expirationHandler = { DispatchQueue.main.async { finish(false) } }
            self.sync(done: finish)
        }
        NotificationCenter.default.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { _ in
            self.scheduleRefresh()
        }
        if Token.get() != nil { observe() }
    }

    func use(token: String) {
        if Token.get() != token {
            Token.set(token)
            UserDefaults.standard.removeObject(forKey: Self.lastKey)
        }
        observe()
    }

    func stop() {
        Token.set(nil)
        UserDefaults.standard.removeObject(forKey: Self.lastKey)
        observers.forEach { reader.store.stop($0) }
        observers = []
        reader.store.disableAllBackgroundDelivery { _, _ in }
        BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: Self.taskId)
    }

    private func observe() {
        guard HKHealthStore.isHealthDataAvailable(), observers.isEmpty else { return }
        var types: [(HKSampleType, HKUpdateFrequency, TimeInterval)] = [(HKObjectType.workoutType(), .immediate, 0)]
        // Steps change all day: send them at most about once an hour.
        if let steps = HKObjectType.quantityType(forIdentifier: .stepCount) { types.append((steps, .hourly, 50 * 60)) }
        for (type, frequency, gap) in types {
            let q = HKObserverQuery(sampleType: type, predicate: nil) { _, completed, error in
                // completed() must always be called, or iOS stops waking the app.
                if error != nil { completed(); return }
                DispatchQueue.main.async {
                    let last = UserDefaults.standard.double(forKey: Self.lastKey)
                    if gap > 0, Date().timeIntervalSince1970 - last < gap { completed(); return }
                    self.sync { _ in completed() }
                }
            }
            reader.store.execute(q)
            observers.append(q)
            reader.store.enableBackgroundDelivery(for: type, frequency: frequency) { _, _ in }
        }
    }

    private func scheduleRefresh() {
        guard Token.get() != nil else { return }
        let r = BGAppRefreshTaskRequest(identifier: Self.taskId)
        r.earliestBeginDate = Date(timeIntervalSinceNow: 4 * 3600)
        try? BGTaskScheduler.shared.submit(r)
    }

    private func sync(done: @escaping (Bool) -> Void) {
        guard let token = Token.get() else { done(true); return }
        waiting.append(done)
        if running { again = true; return }
        running = true
        var bg = UIBackgroundTaskIdentifier.invalid
        let end = {
            if bg != .invalid { UIApplication.shared.endBackgroundTask(bg); bg = .invalid }
        }
        bg = UIApplication.shared.beginBackgroundTask(withName: "raceyah-sync") { end() }
        upload(token) { ok in
            DispatchQueue.main.async {
                self.running = false
                let all = self.waiting
                self.waiting = []
                if self.again && ok {
                    // Something new arrived during the upload: go once more before telling iOS we're done.
                    self.again = false
                    self.sync { ok2 in all.forEach { $0(ok2) } }
                } else {
                    self.again = false
                    all.forEach { $0(ok) }
                }
                end()
            }
        }
    }

    private func upload(_ token: String, done: @escaping (Bool) -> Void) {
        let now = Date(), last = UserDefaults.standard.double(forKey: Self.lastKey)
        // Overlap by 2 days so workouts that reach Apple Health late are caught; the server skips repeats.
        let since = last > 0 ? Date(timeIntervalSince1970: last - 2 * 86400) : now.addingTimeInterval(-7 * 86400)
        reader.read(since: since, until: now) { data in
            guard let data = data,
                  let body = try? JSONSerialization.data(withJSONObject: [
                      "platform": "ios", "background": true, "workouts": data.workouts, "days": data.days,
                  ] as [String: Any]) else { done(false); return }
            var req = URLRequest(url: Self.url, timeoutInterval: 20)
            req.httpMethod = "POST"
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
            req.httpBody = body
            URLSession.shared.dataTask(with: req) { _, resp, _ in
                let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
                DispatchQueue.main.async {
                    // Signed out or switched account while this was uploading: leave the new state alone.
                    if Token.get() == token {
                        if code == 401 { self.stop() }
                        if code == 200 { UserDefaults.standard.set(now.timeIntervalSince1970, forKey: Self.lastKey) }
                    }
                    done(code == 200)
                }
            }.resume()
        }
    }

    /// The sync token, in the keychain. Readable while locked, after the first unlock since a restart.
    private enum Token {
        private static let base: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "app.raceyah.sync",
            kSecAttrAccount as String: "token",
        ]
        static func get() -> String? {
            var q = base
            q[kSecReturnData as String] = true
            var out: AnyObject?
            guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data else { return nil }
            return String(data: d, encoding: .utf8)
        }
        static func set(_ token: String?) {
            SecItemDelete(base as CFDictionary)
            guard let token = token else { return }
            var q = base
            q[kSecValueData as String] = Data(token.utf8)
            q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            SecItemAdd(q as CFDictionary, nil)
        }
    }
}

/// The app's web view, with the Apple Health reader registered.
class RaceYahBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(RaceYahHealthPlugin())
    }
}
