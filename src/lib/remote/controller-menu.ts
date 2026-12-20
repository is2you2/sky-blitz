export const controllerCommands = ['start','online','controller','controls','back','close-room'] as const;
export type ControllerCommand = typeof controllerCommands[number];
export type ControllerMenu = {
	view: 'play' | 'main' | 'online' | 'controller' | 'controls';
	actions: { id: ControllerCommand; label: string; disabled?: boolean }[];
};

export function readControllerMenu(value: unknown): ControllerMenu | undefined {
	if(!value||typeof value!=='object')return;
	const menu=value as ControllerMenu;
	if(!['play','main','online','controller','controls'].includes(menu.view)||!Array.isArray(menu.actions)||menu.actions.length>8)return;
	const actions: ControllerMenu['actions']=[];
	for(const action of menu.actions){
		if(!action||!controllerCommands.includes(action.id)||typeof action.label!=='string'||action.label.length>64||actions.some(item=>item.id===action.id))return;
		actions.push({id:action.id,label:action.label,disabled:action.disabled===true});
	}
	return {view:menu.view,actions};
}
