import UIKit
import Capacitor

/**
 * Native bottom tab bar + floating "+" button with real iOS Liquid Glass
 * (iOS 26+ SDK) and system material fallback (iOS 16.4–18).
 *
 * Floats directly inside `bridge.viewController.view` over the reserved
 * bottom strip of the WKWebView so scroll containers never resize.
 */
@objc(NativeTabBarPlugin)
public class NativeTabBarPlugin: CAPPlugin, CAPBridgedPlugin, UITabBarDelegate {
    public let identifier = "NativeTabBarPlugin"
    public let jsName = "NativeTabBar"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "setState", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openNavBarEditor", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "closeNavBarEditor", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openAreasSheet", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "closeAreasSheet", returnType: CAPPluginReturnPromise)
    ]

    private let areasTabId = "__areas__"
    private var tabBar: UITabBar?
    private var fabButton: UIButton?
    private var fabBottomAboveBar: NSLayoutConstraint?
    private var fabBottomStandalone: NSLayoutConstraint?
    private weak var editorNavController: UINavigationController?
    private weak var areasNavController: UINavigationController?
    private var tabIds: [String] = []
    private var lastTabSignature: String = ""
    private var lastFabSignature: String = ""
    private var lastAccentHex: String = ""
    private var lastIsDark: Bool?
    private var isBarVisible: Bool = false
    private var isFabVisible: Bool = false
    private var isAutoHidden: Bool = false
    private var hasSingleFabAction: Bool = false

    private let lightImpact = UIImpactFeedbackGenerator(style: .light)
    private let mediumImpact = UIImpactFeedbackGenerator(style: .medium)

    @objc func setState(_ call: CAPPluginCall) {
        let barVisible = call.getBool("barVisible") ?? false
        let autoHidden = call.getBool("autoHidden") ?? false
        let tabsRaw = call.getArray("tabs", JSObject.self) ?? []
        let activeTab = call.getString("activeTab")
        let areasActive = call.getBool("areasActive") ?? false
        let areasLabel = call.getString("areasLabel") ?? "Areas"
        let fabVisible = call.getBool("fabVisible") ?? false
        let fabStandalone = call.getBool("fabStandalone") ?? false
        let fabLabel = call.getString("fabLabel") ?? "New"
        let fabIcon = call.getString("fabIcon") ?? "plus"
        let fabItemsRaw = call.getArray("fabItems", JSObject.self) ?? []
        let isDark = call.getBool("isDark") ?? false
        let accentHex = call.getString("accentColor") ?? "#5b8def"

        DispatchQueue.main.async { [weak self] in
            guard let self = self else {
                call.resolve()
                return
            }
            self.ensureViews()
            self.applyTheme(isDark: isDark, accentHex: accentHex)
            self.updateTabs(
                tabsRaw: tabsRaw,
                activeTab: activeTab,
                areasActive: areasActive,
                areasLabel: areasLabel,
                accentHex: accentHex
            )
            self.updateFab(
                label: fabLabel,
                iconKey: fabIcon,
                itemsRaw: fabItemsRaw,
                accentHex: accentHex,
                isDark: isDark
            )
            self.updateVisibility(
                barVisible: barVisible,
                fabVisible: fabVisible,
                fabStandalone: fabStandalone,
                autoHidden: autoHidden
            )
            call.resolve()
        }
    }

    // MARK: - Native Nav Bar Settings Editor (UIKit insetGrouped)

    @objc func openNavBarEditor(_ call: CAPPluginCall) {
        let title = call.getString("title") ?? "Navigationsleiste"
        let hint = call.getString("hint") ?? ""
        let countLabel = call.getString("countLabel") ?? "Bereiche in der Leiste"
        let inBarTitle = call.getString("inBarTitle") ?? "In der Navigationsleiste"
        let outsideTitle = call.getString("outsideTitle") ?? "Nicht in der Leiste"
        let doneLabel = call.getString("doneLabel") ?? "Fertig"
        let rawItems = call.getArray("items", JSObject.self) ?? []
        let visibleCount = call.getInt("visibleCount") ?? 4
        let minVisible = call.getInt("minVisible") ?? 1
        let maxVisible = call.getInt("maxVisible") ?? max(1, rawItems.count)

        let items: [NativeNavBarEditorItem] = rawItems.compactMap { raw in
            guard let id = raw["id"] as? String else { return nil }
            let label = (raw["label"] as? String) ?? id
            let icon = (raw["icon"] as? String) ?? id
            let pinned = (raw["pinned"] as? Bool) ?? false
            return NativeNavBarEditorItem(id: id, label: label, icon: icon, pinned: pinned)
        }

        DispatchQueue.main.async { [weak self] in
            guard let self = self, let presenter = self.bridge?.viewController else {
                call.resolve()
                return
            }
            if let existing = self.editorNavController {
                existing.dismiss(animated: false)
                self.editorNavController = nil
            }
            let isDark = self.lastIsDark ?? (presenter.traitCollection.userInterfaceStyle == .dark)
            let accent = UIColor.fromHex(self.lastAccentHex) ?? .systemBlue

            let editor = NativeNavBarEditorViewController(
                title: title,
                hint: hint,
                countLabel: countLabel,
                inBarTitle: inBarTitle,
                outsideTitle: outsideTitle,
                doneLabel: doneLabel,
                items: items,
                visibleCount: visibleCount,
                minVisible: minVisible,
                maxVisible: maxVisible,
                accentColor: accent,
                symbolProvider: { [weak self] key, selected in
                    self?.symbolImage(for: key, selected: selected)
                },
                onChange: { [weak self] order, count in
                    self?.notifyListeners("navBarChanged", data: [
                        "order": order,
                        "visibleCount": count
                    ])
                },
                onClose: { [weak self] in
                    self?.editorNavController = nil
                    self?.notifyListeners("navBarEditorClosed", data: [:])
                }
            )
            let nav = UINavigationController(rootViewController: editor)
            nav.overrideUserInterfaceStyle = isDark ? .dark : .light
            nav.presentationController?.delegate = editor
            nav.modalPresentationStyle = .pageSheet
            if let sheet = nav.sheetPresentationController {
                sheet.detents = [.large()]
                sheet.prefersGrabberVisible = true
            }
            self.editorNavController = nav
            presenter.present(nav, animated: true)
            call.resolve()
        }
    }

    @objc func closeNavBarEditor(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else {
                call.resolve()
                return
            }
            if let nav = self.editorNavController {
                self.editorNavController = nil
                nav.dismiss(animated: true)
            }
            call.resolve()
        }
    }

    // MARK: - Native Areas Sheet (UIKit insetGrouped)

    @objc func openAreasSheet(_ call: CAPPluginCall) {
        let title = call.getString("title") ?? "Bereiche"
        let outsideTitle = call.getString("outsideTitle") ?? "Außerhalb der Leiste"
        let arrangeLabel = call.getString("arrangeLabel") ?? "Navigationsleiste anpassen…"
        let doneLabel = call.getString("doneLabel") ?? "Fertig"
        let inBarRaw = call.getArray("inBar", JSObject.self) ?? []
        let outsideRaw = call.getArray("outside", JSObject.self) ?? []

        func parse(_ list: [JSObject]) -> [NativeAreasItem] {
            list.compactMap { raw in
                guard let id = raw["id"] as? String else { return nil }
                return NativeAreasItem(
                    id: id,
                    label: (raw["label"] as? String) ?? id,
                    icon: (raw["icon"] as? String) ?? id,
                    active: (raw["active"] as? Bool) ?? false,
                    badgeText: raw["badgeText"] as? String
                )
            }
        }

        let inBar = parse(inBarRaw)
        let outside = parse(outsideRaw)

        DispatchQueue.main.async { [weak self] in
            guard let self = self, let presenter = self.bridge?.viewController else {
                call.resolve()
                return
            }
            if let existing = self.areasNavController {
                existing.dismiss(animated: false)
                self.areasNavController = nil
            }
            let isDark = self.lastIsDark ?? (presenter.traitCollection.userInterfaceStyle == .dark)
            let accent = UIColor.fromHex(self.lastAccentHex) ?? .systemBlue

            let vc = NativeAreasSheetViewController(
                title: title,
                outsideTitle: outsideTitle,
                arrangeLabel: arrangeLabel,
                doneLabel: doneLabel,
                inBar: inBar,
                outside: outside,
                accentColor: accent,
                symbolProvider: { [weak self] key, selected in
                    self?.symbolImage(for: key, selected: selected)
                },
                onPick: { [weak self] id in
                    self?.areasNavController = nil
                    self?.notifyListeners("areasPicked", data: ["id": id])
                },
                onArrange: { [weak self] in
                    self?.areasNavController = nil
                    self?.notifyListeners("areasArrange", data: [:])
                },
                onClose: { [weak self] in
                    self?.areasNavController = nil
                    self?.notifyListeners("areasClosed", data: [:])
                }
            )
            let nav = UINavigationController(rootViewController: vc)
            nav.overrideUserInterfaceStyle = isDark ? .dark : .light
            nav.presentationController?.delegate = vc
            nav.modalPresentationStyle = .pageSheet
            if let sheet = nav.sheetPresentationController {
                sheet.detents = [.medium(), .large()]
                sheet.prefersGrabberVisible = true
            }
            self.areasNavController = nav
            presenter.present(nav, animated: true)
            call.resolve()
        }
    }

    @objc func closeAreasSheet(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else {
                call.resolve()
                return
            }
            if let nav = self.areasNavController {
                self.areasNavController = nil
                nav.dismiss(animated: true)
            }
            call.resolve()
        }
    }

    // MARK: - View Setup

    private func ensureViews() {
        guard tabBar == nil, let host = bridge?.viewController?.view else { return }

        let bar = UITabBar()
        bar.translatesAutoresizingMaskIntoConstraints = false
        bar.delegate = self
        bar.alpha = 0
        bar.isHidden = true

        // Long-press anywhere on the tab bar opens the Areas sheet, matching the web bar.
        let longPress = UILongPressGestureRecognizer(target: self, action: #selector(handleBarLongPress(_:)))
        longPress.minimumPressDuration = 0.45
        bar.addGestureRecognizer(longPress)

        host.addSubview(bar)

        let fab = UIButton(type: .system)
        fab.translatesAutoresizingMaskIntoConstraints = false
        fab.alpha = 0
        fab.isHidden = true
        fab.addTarget(self, action: #selector(handleFabTap), for: .touchUpInside)

        host.addSubview(fab)

        let aboveBar = fab.bottomAnchor.constraint(equalTo: bar.topAnchor, constant: -12)
        let standalone = fab.bottomAnchor.constraint(equalTo: host.safeAreaLayoutGuide.bottomAnchor, constant: -16)
        aboveBar.isActive = true
        self.fabBottomAboveBar = aboveBar
        self.fabBottomStandalone = standalone

        NSLayoutConstraint.activate([
            bar.leadingAnchor.constraint(equalTo: host.leadingAnchor),
            bar.trailingAnchor.constraint(equalTo: host.trailingAnchor),
            bar.bottomAnchor.constraint(equalTo: host.bottomAnchor),

            fab.widthAnchor.constraint(equalToConstant: 56),
            fab.heightAnchor.constraint(equalToConstant: 56),
            fab.trailingAnchor.constraint(equalTo: host.safeAreaLayoutGuide.trailingAnchor, constant: -16),
        ])

        self.tabBar = bar
        self.fabButton = fab
    }

    // MARK: - Theme

    private func applyTheme(isDark: Bool, accentHex: String) {
        guard let bar = tabBar, let fab = fabButton else { return }
        let accent = UIColor.fromHex(accentHex) ?? .systemBlue
        let style: UIUserInterfaceStyle = isDark ? .dark : .light

        if lastIsDark != isDark || lastAccentHex != accentHex {
            lastIsDark = isDark
            lastAccentHex = accentHex

            bar.overrideUserInterfaceStyle = style
            bar.tintColor = accent

            if #unavailable(iOS 26.0) {
                let appearance = UITabBarAppearance()
                appearance.configureWithDefaultBackground()
                appearance.backgroundEffect = UIBlurEffect(style: isDark ? .systemChromeMaterialDark : .systemChromeMaterialLight)
                bar.standardAppearance = appearance
                bar.scrollEdgeAppearance = appearance
            }

            fab.overrideUserInterfaceStyle = style
            fab.tintColor = accent
        }
    }

    // MARK: - Tabs

    private func updateTabs(
        tabsRaw: [JSObject],
        activeTab: String?,
        areasActive: Bool,
        areasLabel: String,
        accentHex: String
    ) {
        guard let bar = tabBar else { return }

        var items: [UITabBarItem] = []
        var ids: [String] = []
        var signatureParts: [String] = []

        for (index, raw) in tabsRaw.enumerated() {
            guard let id = raw["id"] as? String else { continue }
            let label = (raw["label"] as? String) ?? id
            let iconKey = (raw["icon"] as? String) ?? id
            let badgeCount = raw["badgeCount"] as? Int
            let badgeDot = (raw["badgeDot"] as? Bool) ?? false

            let item = UITabBarItem(
                title: label,
                image: symbolImage(for: iconKey, selected: false),
                selectedImage: symbolImage(for: iconKey, selected: true)
            )
            item.tag = index
            item.accessibilityIdentifier = "native-tab-\(id)"
            if let count = badgeCount, count > 0 {
                item.badgeValue = String(count)
            } else if badgeDot {
                item.badgeValue = "•"
            } else {
                item.badgeValue = nil
            }
            items.append(item)
            ids.append(id)
            signatureParts.append("\(id):\(label):\(badgeCount ?? 0):\(badgeDot ? 1 : 0)")
        }

        // Fixed trailing Areas entry (matches NavBar.tsx)
        let areasItem = UITabBarItem(
            title: areasLabel,
            image: symbolImage(for: "areas", selected: false),
            selectedImage: symbolImage(for: "areas", selected: true)
        )
        areasItem.tag = items.count
        areasItem.accessibilityIdentifier = "native-tab-areas"
        items.append(areasItem)
        ids.append(areasTabId)
        signatureParts.append("\(areasTabId):\(areasLabel)")

        let signature = signatureParts.joined(separator: "|")
        if signature != lastTabSignature {
            lastTabSignature = signature
            tabIds = ids
            bar.items = items
        }

        let targetId = areasActive ? areasTabId : activeTab
        if let targetId = targetId, let idx = tabIds.firstIndex(of: targetId), let barItems = bar.items, idx < barItems.count {
            if bar.selectedItem !== barItems[idx] {
                bar.selectedItem = barItems[idx]
            }
        } else {
            bar.selectedItem = nil
        }

        // Keep tint crisp when accent changes
        if let accent = UIColor.fromHex(accentHex) {
            bar.tintColor = accent
        }
    }

    // MARK: - FAB & Native UIMenu

    private func updateFab(
        label: String,
        iconKey: String,
        itemsRaw: [JSObject],
        accentHex: String,
        isDark: Bool
    ) {
        guard let fab = fabButton else { return }
        let accent = UIColor.fromHex(accentHex) ?? .systemBlue

        let itemSig = itemsRaw.map { raw in
            let id = (raw["id"] as? String) ?? ""
            let lbl = (raw["label"] as? String) ?? ""
            let grp = (raw["group"] as? String) ?? ""
            return "\(id):\(lbl):\(grp)"
        }.joined(separator: "|")
        let signature = "\(label)|\(iconKey)|\(accentHex)|\(isDark)|\(itemSig)"
        guard signature != lastFabSignature else { return }
        lastFabSignature = signature

        let symConfig = UIImage.SymbolConfiguration(pointSize: 22, weight: .semibold)
        let image = symbolImage(for: iconKey, selected: false)?.applyingSymbolConfiguration(symConfig)

        if #available(iOS 26.0, *) {
            var cfg = UIButton.Configuration.prominentGlass()
            cfg.image = image
            cfg.baseBackgroundColor = accent
            cfg.baseForegroundColor = .white
            cfg.cornerStyle = .capsule
            fab.configuration = cfg
        } else {
            var cfg = UIButton.Configuration.filled()
            cfg.image = image
            cfg.baseBackgroundColor = accent
            cfg.baseForegroundColor = .white
            cfg.cornerStyle = .capsule
            fab.configuration = cfg
            fab.layer.shadowColor = UIColor.black.cgColor
            fab.layer.shadowOpacity = isDark ? 0.45 : 0.22
            fab.layer.shadowRadius = 10
            fab.layer.shadowOffset = CGSize(width: 0, height: 4)
        }

        fab.accessibilityLabel = label
        fab.accessibilityIdentifier = "native-capture-fab"

        if itemsRaw.isEmpty {
            hasSingleFabAction = true
            fab.menu = nil
            fab.showsMenuAsPrimaryAction = false
        } else {
            hasSingleFabAction = false
            // Group entries in order so UIMenu renders native section dividers.
            var groups: [(id: String, actions: [UIAction])] = []
            for raw in itemsRaw {
                guard let id = raw["id"] as? String else { continue }
                let itemLabel = (raw["label"] as? String) ?? id
                let itemIcon = (raw["icon"] as? String) ?? id
                let groupId = (raw["group"] as? String) ?? "default"

                let action = UIAction(
                    title: itemLabel,
                    image: symbolImage(for: itemIcon, selected: false)
                ) { [weak self] _ in
                    self?.lightImpact.impactOccurred()
                    self?.notifyListeners("fabAction", data: ["id": id])
                }

                if let lastIdx = groups.indices.last, groups[lastIdx].id == groupId {
                    groups[lastIdx].actions.append(action)
                } else {
                    groups.append((id: groupId, actions: [action]))
                }
            }

            let menuChildren: [UIMenuElement] = groups.map { group in
                UIMenu(title: "", options: .displayInline, children: group.actions)
            }
            // Reverse so the primary item ("New Note") sits nearest the thumb.
            fab.menu = UIMenu(title: "", children: menuChildren.reversed())
            fab.showsMenuAsPrimaryAction = true
        }
    }

    // MARK: - Visibility & Auto-Hide

    private func updateVisibility(barVisible: Bool, fabVisible: Bool, fabStandalone: Bool, autoHidden: Bool) {
        guard let bar = tabBar, let fab = fabButton else { return }

        let targetBarShown = barVisible && !autoHidden
        let targetFabShown = fabVisible && (!autoHidden || fabStandalone)

        // Anchor standalone FAB (e.g. NoteScreen pencil) to safe area bottom when tab bar is hidden.
        let useStandaloneAnchor = fabStandalone && !targetBarShown
        fabBottomAboveBar?.isActive = !useStandaloneAnchor
        fabBottomStandalone?.isActive = useStandaloneAnchor

        if isBarVisible == targetBarShown && isFabVisible == targetFabShown && isAutoHidden == autoHidden {
            return
        }
        isBarVisible = targetBarShown
        isFabVisible = targetFabShown
        isAutoHidden = autoHidden

        if targetBarShown { bar.isHidden = false }
        if targetFabShown { fab.isHidden = false }

        let barTranslation: CGFloat = targetBarShown ? 0 : 96
        let fabTranslation: CGFloat = targetFabShown ? 0 : 96

        UIView.animate(
            withDuration: 0.24,
            delay: 0,
            options: [.beginFromCurrentState, .curveEaseInOut, .allowUserInteraction],
            animations: {
                bar.alpha = targetBarShown ? 1 : 0
                bar.transform = CGAffineTransform(translationX: 0, y: barTranslation)
                fab.alpha = targetFabShown ? 1 : 0
                fab.transform = CGAffineTransform(translationX: 0, y: fabTranslation)
            },
            completion: { _ in
                if !self.isBarVisible { bar.isHidden = true }
                if !self.isFabVisible { fab.isHidden = true }
            }
        )
    }

    // MARK: - Actions

    public func tabBar(_ tabBar: UITabBar, didSelect item: UITabBarItem) {
        let index = item.tag
        guard index >= 0 && index < tabIds.count else { return }
        let id = tabIds[index]
        lightImpact.impactOccurred()
        notifyListeners("tabSelected", data: ["id": id])
    }

    @objc private func handleBarLongPress(_ gesture: UILongPressGestureRecognizer) {
        guard gesture.state == .began else { return }
        mediumImpact.impactOccurred()
        notifyListeners("areasLongPressed", data: [:])
    }

    @objc private func handleFabTap() {
        guard hasSingleFabAction else { return }
        lightImpact.impactOccurred()
        notifyListeners("fabPressed", data: [:])
    }

    // MARK: - SF Symbols Mapping

    private func symbolImage(for key: String, selected: Bool) -> UIImage? {
        let name: String
        switch key {
        case "notes": name = selected ? "house.fill" : "house"
        case "today": name = selected ? "sun.max.fill" : "sun.max"
        case "tasks": name = "checklist"
        case "calendar": name = "calendar"
        case "graph": name = "point.3.connected.trianglepath.dotted"
        case "comments": name = selected ? "bubble.left.fill" : "bubble.left"
        case "journal": name = selected ? "book.closed.fill" : "book.closed"
        case "mail": name = selected ? "envelope.fill" : "envelope"
        case "ai": name = "sparkles"
        case "areas": name = selected ? "square.grid.2x2.fill" : "square.grid.2x2"
        case "note": name = "doc.badge.plus"
        case "noteFromTemplate": name = "doc.text"
        case "daily": name = "sun.max"
        case "folder": name = "folder.badge.plus"
        case "base": name = "cylinder"
        case "template": name = "doc.on.doc"
        case "event": name = "calendar.badge.plus"
        case "task": name = "checklist.checked"
        case "mail-compose": name = "square.and.pencil"
        case "pencil": name = "pencil"
        case "plus": name = "plus"
        default: name = "plus"
        }
        return UIImage(systemName: name)
    }
}

private struct NativeNavBarEditorItem {
    let id: String
    let label: String
    let icon: String
    let pinned: Bool
}

/**
 * Genuine iOS Settings-style table editor (insetGrouped + native UIStepper +
 * native three-line drag handles + exact same SF Symbols as the Liquid Glass UITabBar).
 */
private final class NativeNavBarEditorViewController: UITableViewController, UIAdaptivePresentationControllerDelegate {
    private let hintText: String
    private let countLabel: String
    private let inBarTitle: String
    private let outsideTitle: String
    private let doneLabel: String
    private var items: [NativeNavBarEditorItem]
    private var visibleCount: Int
    private let minVisible: Int
    private let maxVisible: Int
    private let accentColor: UIColor
    private let symbolProvider: (String, Bool) -> UIImage?
    private let onChange: ([String], Int) -> Void
    private let onClose: () -> Void
    private var didClose = false

    private let lightImpact = UIImpactFeedbackGenerator(style: .light)

    init(
        title: String,
        hint: String,
        countLabel: String,
        inBarTitle: String,
        outsideTitle: String,
        doneLabel: String,
        items: [NativeNavBarEditorItem],
        visibleCount: Int,
        minVisible: Int,
        maxVisible: Int,
        accentColor: UIColor,
        symbolProvider: @escaping (String, Bool) -> UIImage?,
        onChange: @escaping ([String], Int) -> Void,
        onClose: @escaping () -> Void
    ) {
        self.hintText = hint
        self.countLabel = countLabel
        self.inBarTitle = inBarTitle
        self.outsideTitle = outsideTitle
        self.doneLabel = doneLabel
        self.items = items
        self.visibleCount = max(minVisible, min(maxVisible, visibleCount))
        self.minVisible = minVisible
        self.maxVisible = maxVisible
        self.accentColor = accentColor
        self.symbolProvider = symbolProvider
        self.onChange = onChange
        self.onClose = onClose
        super.init(style: .insetGrouped)
        self.title = title
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        navigationItem.rightBarButtonItem = UIBarButtonItem(
            title: doneLabel,
            style: .done,
            target: self,
            action: #selector(handleDone)
        )
        navigationController?.navigationBar.tintColor = accentColor
        tableView.isEditing = true
        tableView.allowsSelectionDuringEditing = true
        tableView.register(UITableViewCell.self, forCellReuseIdentifier: "item")
        tableView.register(UITableViewCell.self, forCellReuseIdentifier: "stepper")
    }

    @objc private func handleDone() {
        emitCloseOnce()
        dismiss(animated: true)
    }

    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        emitCloseOnce()
    }

    private func emitCloseOnce() {
        guard !didClose else { return }
        didClose = true
        onClose()
    }

    private func emitChange() {
        onChange(items.map(\.id), visibleCount)
    }

    // MARK: - UITableViewDataSource

    override func numberOfSections(in tableView: UITableView) -> Int {
        return 3
    }

    override func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        switch section {
        case 0: return 1
        case 1: return min(visibleCount, items.count)
        case 2: return max(0, items.count - visibleCount)
        default: return 0
        }
    }

    override func tableView(_ tableView: UITableView, titleForHeaderInSection section: Int) -> String? {
        switch section {
        case 1: return inBarTitle
        case 2: return outsideTitle
        default: return nil
        }
    }

    override func tableView(_ tableView: UITableView, titleForFooterInSection section: Int) -> String? {
        return section == 0 && !hintText.isEmpty ? hintText : nil
    }

    override func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        if indexPath.section == 0 {
            let cell = tableView.dequeueReusableCell(withIdentifier: "stepper", for: indexPath)
            var content = cell.defaultContentConfiguration()
            content.text = countLabel
            content.secondaryText = "\(visibleCount)"
            content.secondaryTextProperties.font = .monospacedDigitSystemFont(ofSize: 16, weight: .semibold)
            content.secondaryTextProperties.color = accentColor
            cell.contentConfiguration = content
            cell.selectionStyle = .none

            let stepper = UIStepper()
            stepper.minimumValue = Double(minVisible)
            stepper.maximumValue = Double(min(maxVisible, items.count))
            stepper.value = Double(visibleCount)
            stepper.addTarget(self, action: #selector(handleStepperChanged(_:)), for: .valueChanged)
            cell.accessoryView = stepper
            cell.editingAccessoryView = stepper
            return cell
        }

        let itemIndex = indexPath.section == 1 ? indexPath.row : (visibleCount + indexPath.row)
        let item = items[itemIndex]
        let isInBar = indexPath.section == 1

        let cell = tableView.dequeueReusableCell(withIdentifier: "item", for: indexPath)
        var content = cell.defaultContentConfiguration()
        content.text = item.label
        content.image = symbolProvider(item.icon, isInBar)
        content.imageProperties.tintColor = isInBar ? accentColor : .secondaryLabel
        content.textProperties.color = isInBar ? .label : .secondaryLabel
        cell.contentConfiguration = content
        cell.showsReorderControl = !item.pinned
        return cell
    }

    @objc private func handleStepperChanged(_ sender: UIStepper) {
        let next = Int(sender.value.rounded())
        guard next != visibleCount else { return }
        lightImpact.impactOccurred()
        visibleCount = max(minVisible, min(min(maxVisible, items.count), next))
        tableView.reloadData()
        emitChange()
    }

    // MARK: - Editing & Reordering

    override func tableView(_ tableView: UITableView, editingStyleForRowAt indexPath: IndexPath) -> UITableViewCell.EditingStyle {
        return .none
    }

    override func tableView(_ tableView: UITableView, shouldIndentWhileEditingRowAt indexPath: IndexPath) -> Bool {
        return false
    }

    override func tableView(_ tableView: UITableView, canMoveRowAt indexPath: IndexPath) -> Bool {
        guard indexPath.section == 1 || indexPath.section == 2 else { return false }
        let idx = indexPath.section == 1 ? indexPath.row : (visibleCount + indexPath.row)
        return !items[idx].pinned
    }

    override func tableView(
        _ tableView: UITableView,
        targetIndexPathForMoveFromRowAt sourceIndexPath: IndexPath,
        toProposedIndexPath proposedDestinationIndexPath: IndexPath
    ) -> IndexPath {
        if proposedDestinationIndexPath.section == 0 {
            let firstMovable = items.firstIndex(where: { !$0.pinned }) ?? 0
            return IndexPath(row: min(firstMovable, max(0, visibleCount - 1)), section: 1)
        }
        if proposedDestinationIndexPath.section == 1 {
            let pinnedCount = items.prefix(visibleCount).filter(\.pinned).count
            if proposedDestinationIndexPath.row < pinnedCount {
                return IndexPath(row: pinnedCount, section: 1)
            }
        }
        return proposedDestinationIndexPath
    }

    override func tableView(
        _ tableView: UITableView,
        moveRowAt sourceIndexPath: IndexPath,
        to destinationIndexPath: IndexPath
    ) {
        let fromIdx = sourceIndexPath.section == 1 ? sourceIndexPath.row : (visibleCount + sourceIndexPath.row)
        let moved = items.remove(at: fromIdx)

        var toIdx: Int
        if destinationIndexPath.section == 1 {
            toIdx = destinationIndexPath.row
        } else {
            toIdx = (sourceIndexPath.section == 1 ? visibleCount - 1 : visibleCount) + destinationIndexPath.row
        }
        toIdx = max(0, min(items.count, toIdx))
        items.insert(moved, at: toIdx)

        // Keep pinned rows anchored at the top.
        let pinned = items.filter(\.pinned)
        let rest = items.filter { !$0.pinned }
        items = pinned + rest

        lightImpact.impactOccurred()
        emitChange()
        tableView.reloadData()
    }

    override func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        guard indexPath.section == 1 || indexPath.section == 2 else { return }
        let idx = indexPath.section == 1 ? indexPath.row : (visibleCount + indexPath.row)
        let item = items[idx]
        guard !item.pinned else { return }

        if indexPath.section == 1 && visibleCount > minVisible {
            // Move item to just outside the bar.
            items.remove(at: idx)
            let insertAt = max(0, min(items.count, visibleCount - 1))
            items.insert(item, at: insertAt)
            visibleCount -= 1
            lightImpact.impactOccurred()
            tableView.reloadData()
            emitChange()
        } else if indexPath.section == 2 && visibleCount < min(maxVisible, items.count) {
            // Promote item into the bar.
            items.remove(at: idx)
            items.insert(item, at: visibleCount)
            visibleCount += 1
            lightImpact.impactOccurred()
            tableView.reloadData()
            emitChange()
        }
    }
}

private struct NativeAreasItem {
    let id: String
    let label: String
    let icon: String
    let active: Bool
    let badgeText: String?
}

/**
 * Genuine iOS Areas sheet (insetGrouped + medium/large detents + exact same
 * SF Symbols as UITabBar and NavBar editor).
 */
private final class NativeAreasSheetViewController: UITableViewController, UIAdaptivePresentationControllerDelegate {
    private let outsideTitle: String
    private let arrangeLabel: String
    private let doneLabel: String
    private let inBar: [NativeAreasItem]
    private let outside: [NativeAreasItem]
    private let accentColor: UIColor
    private let symbolProvider: (String, Bool) -> UIImage?
    private let onPick: (String) -> Void
    private let onArrange: () -> Void
    private let onClose: () -> Void
    private var didFinish = false
    private let lightImpact = UIImpactFeedbackGenerator(style: .light)

    init(
        title: String,
        outsideTitle: String,
        arrangeLabel: String,
        doneLabel: String,
        inBar: [NativeAreasItem],
        outside: [NativeAreasItem],
        accentColor: UIColor,
        symbolProvider: @escaping (String, Bool) -> UIImage?,
        onPick: @escaping (String) -> Void,
        onArrange: @escaping () -> Void,
        onClose: @escaping () -> Void
    ) {
        self.outsideTitle = outsideTitle
        self.arrangeLabel = arrangeLabel
        self.doneLabel = doneLabel
        self.inBar = inBar
        self.outside = outside
        self.accentColor = accentColor
        self.symbolProvider = symbolProvider
        self.onPick = onPick
        self.onArrange = onArrange
        self.onClose = onClose
        super.init(style: .insetGrouped)
        self.title = title
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        navigationItem.rightBarButtonItem = UIBarButtonItem(
            title: doneLabel,
            style: .done,
            target: self,
            action: #selector(handleDone)
        )
        navigationController?.navigationBar.tintColor = accentColor
        tableView.register(UITableViewCell.self, forCellReuseIdentifier: "area")
    }

    @objc private func handleDone() {
        guard !didFinish else { return }
        didFinish = true
        dismiss(animated: true) { [onClose] in onClose() }
    }

    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        guard !didFinish else { return }
        didFinish = true
        onClose()
    }

    override func numberOfSections(in tableView: UITableView) -> Int {
        return outside.isEmpty ? 2 : 3
    }

    private func isOutsideSection(_ section: Int) -> Bool {
        return !outside.isEmpty && section == 1
    }

    private func isArrangeSection(_ section: Int) -> Bool {
        return outside.isEmpty ? section == 1 : section == 2
    }

    override func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        if section == 0 { return inBar.count }
        if isOutsideSection(section) { return outside.count }
        return 1
    }

    override func tableView(_ tableView: UITableView, titleForHeaderInSection section: Int) -> String? {
        return isOutsideSection(section) ? outsideTitle : nil
    }

    override func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: "area", for: indexPath)
        var content = cell.defaultContentConfiguration()

        if isArrangeSection(indexPath.section) {
            content.text = arrangeLabel
            content.image = UIImage(systemName: "slider.horizontal.3")
            content.imageProperties.tintColor = accentColor
            content.textProperties.color = accentColor
            cell.accessoryType = .disclosureIndicator
            cell.tintColor = accentColor
            cell.contentConfiguration = content
            return cell
        }

        let item = indexPath.section == 0 ? inBar[indexPath.row] : outside[indexPath.row]
        content.text = item.label
        content.secondaryText = item.badgeText
        content.image = symbolProvider(item.icon, item.active)
        content.imageProperties.tintColor = item.active ? accentColor : .secondaryLabel
        content.textProperties.color = item.active ? accentColor : .label
        content.textProperties.font = item.active ? .preferredFont(forTextStyle: .headline) : .preferredFont(forTextStyle: .body)
        cell.accessoryType = item.active ? .checkmark : .none
        cell.tintColor = accentColor
        cell.contentConfiguration = content
        return cell
    }

    override func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        guard !didFinish else { return }
        didFinish = true
        lightImpact.impactOccurred()

        if isArrangeSection(indexPath.section) {
            dismiss(animated: true) { [onArrange] in onArrange() }
            return
        }

        let item = indexPath.section == 0 ? inBar[indexPath.row] : outside[indexPath.row]
        dismiss(animated: true) { [onPick] in onPick(item.id) }
    }
}

private extension UIColor {
    static func fromHex(_ raw: String) -> UIColor? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.hasPrefix("#") else { return nil }
        let hex = String(trimmed.dropFirst())
        var value: UInt64 = 0
        guard Scanner(string: hex).scanHexInt64(&value) else { return nil }
        switch hex.count {
        case 3:
            let r = CGFloat((value >> 8) & 0xF) / 15.0
            let g = CGFloat((value >> 4) & 0xF) / 15.0
            let b = CGFloat(value & 0xF) / 15.0
            return UIColor(red: r, green: g, blue: b, alpha: 1.0)
        case 6:
            let r = CGFloat((value >> 16) & 0xFF) / 255.0
            let g = CGFloat((value >> 8) & 0xFF) / 255.0
            let b = CGFloat(value & 0xFF) / 255.0
            return UIColor(red: r, green: g, blue: b, alpha: 1.0)
        case 8:
            let r = CGFloat((value >> 24) & 0xFF) / 255.0
            let g = CGFloat((value >> 16) & 0xFF) / 255.0
            let b = CGFloat((value >> 8) & 0xFF) / 255.0
            let a = CGFloat(value & 0xFF) / 255.0
            return UIColor(red: r, green: g, blue: b, alpha: a)
        default:
            return nil
        }
    }
}
