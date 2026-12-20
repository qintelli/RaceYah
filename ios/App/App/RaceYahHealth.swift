import Foundation
import Capacitor
import HealthKit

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
    ]

    private let store = HKHealthStore()

    private var readTypes: Set<HKObjectType> {
        var s: Set<HKObjectType> = [HKObjectType.workoutType()]
        let ids: [HKQuantityTypeIdentifier] = [.stepCount, .distanceWalkingRunning, .distanceCycling, .distanceSwimming, .flightsClimbed]
        for id in ids { if let t = HKObjectType.quantityType(forIdentifier: id) { s.insert(t) } }
        return s
    }

    @objc func available(_ call: CAPPluginCall) {
        call.resolve(["available": HKHealthStore.isHealthDataAvailable()])
    }

    @objc func authorize(_ call: CAPPluginCall) {
        guard HKHealthStore.isHealthDataAvailable() else {
            call.reject("Apple Health is not available on this device")
            return
        }
        store.requestAuthorization(toShare: nil, read: readTypes) { ok, error in
            if let error = error { call.reject(error.localizedDescription); return }
            call.resolve(["ok": ok])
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

        readWorkouts(since: since, until: now) { workouts in
            self.readDays(since: since, until: now) { days in
                call.resolve(["workouts": workouts, "days": days])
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

    private func readWorkouts(since: Date, until: Date, done: @escaping ([[String: Any]]) -> Void) {
        let pred = HKQuery.predicateForSamples(withStart: since, end: until, options: [])
        let sort = NSSortDescriptor(key: HKSampleSortIdentifierStartDate, ascending: true)
        let q = HKSampleQuery(sampleType: .workoutType(), predicate: pred, limit: 300, sortDescriptors: [sort]) { _, samples, _ in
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

    private func readDays(since: Date, until: Date, done: @escaping ([[String: Any]]) -> Void) {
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
        q.initialResultsHandler = { _, results, _ in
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

/// The app's web view, with the Apple Health reader registered.
class RaceYahBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(RaceYahHealthPlugin())
    }
}
